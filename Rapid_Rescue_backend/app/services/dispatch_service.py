import asyncio
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from fastapi import HTTPException, status

from app.models.driver import Driver, VerificationStatus, DutyStatus, AvailabilityStatus
from app.models.driver_location import DriverLocation
from app.models.emergency import Emergency, EmergencyStatus
from app.models.emergency_response import EmergencyResponse, ResponseAction
from app.models.ambulance import Ambulance
from app.models.telemetry import ETAPredictionLog
from app.utils.distance import haversine_distance_km
from app.websocket.manager import manager as ws_manager
from app.services.eta_service import ETAService
from app.services.push_service import PushService
from app.services.routing_service import RoutingService

logger = logging.getLogger("dispatch_service")

TIMEOUT_PRIORITY_MAP = {
    "CRITICAL": 20,
    "HIGH": 40,
    "NORMAL": 60,
}


class DispatchService:
    @staticmethod
    async def get_latest_driver_location(db: AsyncSession, driver_id: str) -> Optional[DriverLocation]:
        stmt = (
            select(DriverLocation)
            .where(DriverLocation.driver_id == driver_id)
            .order_by(desc(DriverLocation.recorded_at))
            .limit(1)
        )
        return (await db.execute(stmt)).scalar_one_or_none()

    @staticmethod
    async def find_eligible_candidates(
        db: AsyncSession,
        pickup_lat: float,
        pickup_lon: float,
        max_stale_seconds: int = 60,
    ) -> List[Dict[str, Any]]:
        # Query drivers with VERIFIED, ONLINE, AVAILABLE status
        stmt = select(Driver).where(
            Driver.verification_status == VerificationStatus.VERIFIED.value,
            Driver.duty_status == DutyStatus.ONLINE.value,
            Driver.availability_status == AvailabilityStatus.AVAILABLE.value,
        )
        drivers = (await db.execute(stmt)).scalars().all()

        now = datetime.now(timezone.utc)
        candidates = []

        for driver in drivers:
            loc = await DispatchService.get_latest_driver_location(db, driver.id)
            if not loc:
                continue

            # Check for stale location
            rec_at = loc.recorded_at
            if rec_at.tzinfo is None:
                rec_at = rec_at.replace(tzinfo=timezone.utc)

            time_diff = (now - rec_at).total_seconds()
            if time_diff > max_stale_seconds:
                continue

            dist_km = haversine_distance_km(pickup_lat, pickup_lon, loc.latitude, loc.longitude)
            candidates.append({
                "driver": driver,
                "location": loc,
                "distance_km": dist_km,
            })

        # Pre-sort by Haversine distance, then rank top 5 by road route-ETA
        candidates.sort(key=lambda c: c["distance_km"])
        for cand in candidates[:5]:
            loc = cand["location"]
            route = await RoutingService.get_route(loc.latitude, loc.longitude, pickup_lat, pickup_lon)
            cand["route_eta_minutes"] = route.duration_minutes
            cand["distance_km"] = route.distance_km
            cand["route_provider"] = route.provider

        candidates.sort(
            key=lambda c: (c.get("route_eta_minutes", float("inf")), c["distance_km"])
        )
        return candidates

    @staticmethod
    async def dispatch_to_next_candidate(
        db: AsyncSession,
        emergency_id_str: str,
        traffic_level: Optional[int] = None,
        avg_speed_kmh: Optional[float] = None,
    ) -> Optional[Dict[str, Any]]:
        try:
            emergency_uuid = uuid.UUID(emergency_id_str)
        except ValueError:
            return None

        stmt = select(Emergency).where(Emergency.id == emergency_uuid).with_for_update()
        emergency = (await db.execute(stmt)).scalar_one_or_none()

        if not emergency or emergency.status != EmergencyStatus.SEARCHING.value:
            return None

        # Fetch drivers who have already responded (ACCEPT, REJECT, or TIMEOUT)
        resp_stmt = select(EmergencyResponse.driver_id).where(EmergencyResponse.request_id == emergency_id_str)
        responded_driver_ids = set((await db.execute(resp_stmt)).scalars().all())

        # Also skip drivers who rejected/timed out another emergency within the last 30s
        cooldown_cutoff = datetime.now(timezone.utc) - timedelta(seconds=30)
        recent_skip_stmt = select(EmergencyResponse.driver_id).where(
            EmergencyResponse.action.in_([ResponseAction.REJECT.value, ResponseAction.TIMEOUT.value]),
            EmergencyResponse.response_timestamp >= cooldown_cutoff,
        )
        recently_declined_ids = set((await db.execute(recent_skip_stmt)).scalars().all())

        all_candidates = await DispatchService.find_eligible_candidates(
            db=db,
            pickup_lat=emergency.latitude,
            pickup_lon=emergency.longitude,
        )

        eligible_candidates = [
            c
            for c in all_candidates
            if c["driver"].id not in responded_driver_ids and c["driver"].id not in recently_declined_ids
        ]

        if len(responded_driver_ids) >= 3 or (len(responded_driver_ids) > 0 and not eligible_candidates):
            emergency.current_candidate_driver_id = None
            emergency.response_deadline = None
            emergency.status = EmergencyStatus.UNASSIGNED.value
            await db.commit()

            unassigned_payload = {
                "emergencyId": emergency_id_str,
                "status": EmergencyStatus.UNASSIGNED.value,
                "priority": emergency.priority or "CRITICAL",
                "latitude": emergency.latitude,
                "longitude": emergency.longitude,
                "failedAttempts": len(responded_driver_ids),
            }
            await ws_manager.send_event_to_admin("EMERGENCY_UNASSIGNED", unassigned_payload)
            await PushService.send_to_role(
                db=db,
                role="ADMIN",
                title="Unassigned Emergency Alert",
                body=f"Emergency {emergency_id_str[:8]} could not be assigned after {len(responded_driver_ids)} attempts.",
                data=unassigned_payload,
            )
            return None

        if not eligible_candidates:
            emergency.current_candidate_driver_id = None
            emergency.response_deadline = None
            await db.commit()
            return None

        top_candidate = eligible_candidates[0]
        driver: Driver = top_candidate["driver"]
        dist_km: float = top_candidate["distance_km"]
        route_eta: Optional[float] = top_candidate.get("route_eta_minutes")
        route_provider: str = top_candidate.get("route_provider", "ML_FALLBACK")

        priority_upper = (emergency.priority or "CRITICAL").upper()
        timeout_seconds = TIMEOUT_PRIORITY_MAP.get(priority_upper, 60)

        now = datetime.now(timezone.utc)
        deadline = now + timedelta(seconds=timeout_seconds)

        emergency.current_candidate_driver_id = driver.id
        emergency.dispatch_offered_at = now
        emergency.response_deadline = deadline

        # Use route-ETA as baseline; fall back to ML ETAService
        eta_minutes = route_eta or ETAService.predict_eta_safe(
            distance_km=dist_km,
            traffic_level=traffic_level,
            avg_speed_kmh=avg_speed_kmh,
            hour=now.hour,
            day_of_week=now.weekday(),
        )
        if eta_minutes is not None:
            db.add(
                ETAPredictionLog(
                    emergency_id=emergency.id,
                    driver_id=driver.id,
                    provider=route_provider,
                    predicted_eta_minutes=float(eta_minutes),
                    predicted_distance_km=float(dist_km),
                )
            )
        await db.commit()

        # Send WebSocket offer notification to candidate driver with complete details
        created_at_iso = emergency.created_at.isoformat() if emergency.created_at else now.isoformat()
        ws_payload = {
            "emergencyId": str(emergency.id),
            "emergencyType": emergency.emergency_type or "MEDICAL_EMERGENCY",
            "priority": priority_upper,
            "patientName": emergency.patient_name or emergency.patient_id,
            "patientPhone": emergency.patient_phone or "",
            "patientPhoto": f"/api/v1/emergencies/{emergency.id}/photos/front",
            "photoUrl": f"/api/v1/emergencies/{emergency.id}/photos/front",
            "pickupAddress": emergency.pickup_address or "",
            "patient": {
                "name": emergency.patient_name or emergency.patient_id,
                "phone": emergency.patient_phone or "",
                "photoUrl": f"/api/v1/emergencies/{emergency.id}/photos/front"
            },
            "pickupLocation": {
                "latitude": emergency.latitude,
                "longitude": emergency.longitude,
            },
            "pickup": {
                "latitude": emergency.latitude,
                "longitude": emergency.longitude,
            },
            "latitude": emergency.latitude,
            "longitude": emergency.longitude,
            "createdAt": created_at_iso,
            "responseDeadline": deadline.isoformat(),
            "timeoutSeconds": timeout_seconds,
            "distance": round(dist_km, 2),
            "distanceKm": round(dist_km, 2),
        }
        if eta_minutes is not None:
            ws_payload["eta"] = eta_minutes
            ws_payload["etaMinutes"] = eta_minutes

        await ws_manager.send_event_to_driver(
            driver_id=driver.id,
            event_type="EMERGENCY_DISPATCH",
            data=ws_payload,
        )
        await PushService.send_to_user(
            db=db,
            user_id=driver.id,
            role="DRIVER",
            title=f"🚨 {priority_upper} Emergency Dispatch",
            body=f"Patient {round(dist_km, 1)} km away • Respond within {timeout_seconds}s",
            data={"emergencyId": emergency_id_str, "type": "EMERGENCY_DISPATCH"},
        )

        # Schedule automatic background timeout task
        asyncio.create_task(
            DispatchService.schedule_timeout_check(
                emergency_id_str=emergency_id_str,
                offered_driver_id=driver.id,
                timeout_seconds=timeout_seconds,
            )
        )

        return {
            "driver_id": driver.id,
            "distance_km": dist_km,
            "timeout_seconds": timeout_seconds,
            "response_deadline": deadline,
            "eta_minutes": eta_minutes,
        }

    @staticmethod
    async def schedule_timeout_check(
        emergency_id_str: str,
        offered_driver_id: str,
        timeout_seconds: int,
    ):
        await asyncio.sleep(timeout_seconds)

        from app.database.database import AsyncSessionLocal
        async with AsyncSessionLocal() as db:
            try:
                emergency_uuid = uuid.UUID(emergency_id_str)
                stmt = select(Emergency).where(Emergency.id == emergency_uuid).with_for_update()
                emergency = (await db.execute(stmt)).scalar_one_or_none()

                if not emergency:
                    return

                # Prevent duplicate / stale timeout processing
                if (
                    emergency.status != EmergencyStatus.SEARCHING.value
                    or emergency.current_candidate_driver_id != offered_driver_id
                ):
                    return

                now = datetime.now(timezone.utc)

                # Record TIMEOUT response entry
                resp_record = EmergencyResponse(
                    request_id=emergency_id_str,
                    driver_id=offered_driver_id,
                    action=ResponseAction.TIMEOUT.value,
                    response_timestamp=now,
                )
                db.add(resp_record)

                # Keep driver AVAILABLE if still ONLINE
                driver_stmt = select(Driver).where(Driver.id == offered_driver_id)
                driver = (await db.execute(driver_stmt)).scalar_one_or_none()
                if driver and driver.duty_status == DutyStatus.ONLINE.value:
                    driver.availability_status = AvailabilityStatus.AVAILABLE.value
                    driver.updated_at = now

                emergency.current_candidate_driver_id = None
                emergency.response_deadline = None
                await db.commit()

                # Send WS event for timeout
                await ws_manager.send_event_to_driver(
                    driver_id=offered_driver_id,
                    event_type="DISPATCH_TIMEOUT",
                    data={
                        "requestId": emergency_id_str,
                        "status": "TIMEOUT",
                    },
                )

                # Automatically trigger dispatch to next eligible candidate
                await DispatchService.dispatch_to_next_candidate(db, emergency_id_str)

            except Exception as e:
                await db.rollback()
                logger.error(f"Error in schedule_timeout_check for {emergency_id_str}: {e}")

    @staticmethod
    async def respond_to_dispatch(
        db: AsyncSession,
        driver: Driver,
        request_id_str: str,
        action_str: str,
    ) -> EmergencyResponse:
        action_upper = action_str.upper()
        if action_upper not in [ResponseAction.ACCEPT.value, ResponseAction.REJECT.value, ResponseAction.TIMEOUT.value]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid action. Allowed actions: ACCEPT, REJECT, TIMEOUT."
            )

        # Parse UUID for Emergency lookup
        try:
            emergency_uuid = uuid.UUID(request_id_str)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid emergency request ID format. Must be a valid UUID."
            )

        now = datetime.now(timezone.utc)

        if action_upper == ResponseAction.ACCEPT.value:
            # Atomic row locking with with_for_update
            stmt = select(Emergency).where(Emergency.id == emergency_uuid).with_for_update()
            emergency = (await db.execute(stmt)).scalar_one_or_none()

            if not emergency:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Emergency request '{request_id_str}' not found."
                )

            # Check if emergency is already assigned, accepted, or offered to someone else
            if emergency.assigned_driver_id or emergency.status in [EmergencyStatus.ACCEPTED.value, EmergencyStatus.ASSIGNED.value, EmergencyStatus.COMPLETED.value]:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Incident already assigned to another responder"
                )

            if emergency.current_candidate_driver_id and emergency.current_candidate_driver_id != driver.id:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Incident dispatch offer expired or assigned to another responder"
                )

            # Assign emergency to driver and set state
            emergency.assigned_driver_id = driver.id
            emergency.current_candidate_driver_id = None
            emergency.response_deadline = None
            emergency.status = EmergencyStatus.ACCEPTED.value
            emergency.accepted_at = now

            # Update driver availability to BUSY
            driver.availability_status = AvailabilityStatus.BUSY.value
            driver.updated_at = now

        else:
            # REJECT or TIMEOUT: Driver remains AVAILABLE
            stmt = select(Emergency).where(Emergency.id == emergency_uuid).with_for_update()
            emergency = (await db.execute(stmt)).scalar_one_or_none()
            if not emergency:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Emergency request '{request_id_str}' not found."
                )

            if emergency.current_candidate_driver_id == driver.id:
                emergency.current_candidate_driver_id = None
                emergency.response_deadline = None

            if driver.duty_status == DutyStatus.ONLINE.value:
                driver.availability_status = AvailabilityStatus.AVAILABLE.value
                driver.updated_at = now

        # Record emergency response entry
        resp_record = EmergencyResponse(
            request_id=request_id_str,
            driver_id=driver.id,
            action=action_upper,
            response_timestamp=now,
        )
        db.add(resp_record)

        await db.commit()
        await db.refresh(resp_record)

        # Notify via WebSocket if active connection exists
        await ws_manager.send_event_to_driver(
            driver_id=driver.id,
            event_type="DISPATCH_RESPONSE_ACK",
            data={
                "requestId": request_id_str,
                "action": action_upper,
                "status": emergency.status
            }
        )

        if action_upper == ResponseAction.ACCEPT.value:
            # Fetch driver ambulance profile
            amb_stmt = select(Ambulance).where(Ambulance.driver_id == driver.id)
            ambulance = (await db.execute(amb_stmt)).scalar_one_or_none()

            # 1. Send DRIVER_ASSIGNED event to Patient WebSocket
            driver_assigned_payload = {
                "emergencyId": request_id_str,
                "driver": {
                    "driverId": driver.id,
                    "name": driver.full_name,
                    "phone": driver.mobile_number
                },
                "ambulance": {
                    "ambulanceId": ambulance.id if ambulance else None,
                    "registrationNumber": ambulance.registration_number if ambulance else None,
                    "ambulanceType": ambulance.ambulance_type if ambulance else "BLS"
                },
                "assignedAt": now.isoformat()
            }
            await ws_manager.send_event_to_patient(key=request_id_str, event_type="DRIVER_ASSIGNED", data=driver_assigned_payload)
            if emergency.patient_id:
                await ws_manager.send_event_to_patient(key=emergency.patient_id, event_type="DRIVER_ASSIGNED", data=driver_assigned_payload)
                await PushService.send_to_user(
                    db=db,
                    user_id=emergency.patient_id,
                    role="PATIENT",
                    title="🚑 Ambulance Assigned",
                    body=f"{driver.full_name} is on the way.",
                    data={"emergencyId": request_id_str, "type": "DRIVER_ASSIGNED"},
                )

            # 2. Send PATIENT_LOCATION event to Driver WebSocket
            patient_loc_payload = {
                "emergencyId": request_id_str,
                "latitude": emergency.latitude,
                "longitude": emergency.longitude,
                "accuracy": emergency.accuracy,
                "address": emergency.pickup_address or "",
                "updatedAt": now.isoformat(),
            }
            await ws_manager.send_event_to_driver(driver_id=driver.id, event_type="PATIENT_LOCATION", data=patient_loc_payload)

        # If REJECT or TIMEOUT, trigger dispatch to next candidate automatically
        if action_upper in [ResponseAction.REJECT.value, ResponseAction.TIMEOUT.value]:
            await DispatchService.dispatch_to_next_candidate(db, request_id_str)

        return resp_record

    @staticmethod
    async def complete_incident(
        db: AsyncSession,
        driver: Driver,
        request_id_str: str,
    ) -> Emergency:
        try:
            emergency_uuid = uuid.UUID(request_id_str)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid emergency request ID format. Must be a valid UUID."
            )

        stmt = select(Emergency).where(Emergency.id == emergency_uuid).with_for_update()
        emergency = (await db.execute(stmt)).scalar_one_or_none()

        if not emergency:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Emergency request '{request_id_str}' not found."
            )

        now = datetime.now(timezone.utc)
        emergency.status = EmergencyStatus.COMPLETED.value
        emergency.completed_at = now
        emergency.current_candidate_driver_id = None
        emergency.response_deadline = None

        # Make driver AVAILABLE again if online
        if driver.duty_status == DutyStatus.ONLINE.value:
            driver.availability_status = AvailabilityStatus.AVAILABLE.value
        driver.updated_at = now

        await db.commit()
        await db.refresh(emergency)

        completed_payload = {
            "requestId": request_id_str,
            "emergencyId": request_id_str,
            "status": "COMPLETED",
            "completedAt": now.isoformat()
        }

        # Send status update events to Driver and Patient
        await ws_manager.send_event_to_driver(
            driver_id=driver.id,
            event_type="REQUEST_UPDATE",
            data=completed_payload
        )
        await ws_manager.send_event_to_patient(
            key=request_id_str,
            event_type="EMERGENCY_COMPLETED",
            data=completed_payload
        )
        if emergency.patient_id:
            await ws_manager.send_event_to_patient(
                key=emergency.patient_id,
                event_type="EMERGENCY_COMPLETED",
                data=completed_payload
            )

        return emergency

    @staticmethod
    async def transition_trip_status(
        db: AsyncSession,
        driver: Driver,
        request_id_str: str,
        next_status_str: str,
    ) -> tuple[Emergency, str]:
        """
        Server-side enforced trip state machine:
        ACCEPTED -> IN_PROGRESS -> ARRIVED -> PATIENT_PICKED -> COMPLETED
        """
        allowed_transitions = {
            EmergencyStatus.ACCEPTED.value: EmergencyStatus.IN_PROGRESS.value,
            EmergencyStatus.ASSIGNED.value: EmergencyStatus.IN_PROGRESS.value,
            EmergencyStatus.IN_PROGRESS.value: EmergencyStatus.ARRIVED.value,
            EmergencyStatus.ARRIVED.value: EmergencyStatus.PATIENT_PICKED.value,
            EmergencyStatus.PATIENT_PICKED.value: EmergencyStatus.COMPLETED.value,
        }

        target = next_status_str.strip().upper()
        try:
            emergency_uuid = uuid.UUID(request_id_str)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid emergency request ID format. Must be a valid UUID.",
            )

        stmt = select(Emergency).where(Emergency.id == emergency_uuid).with_for_update()
        emergency = (await db.execute(stmt)).scalar_one_or_none()
        if not emergency:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Emergency request '{request_id_str}' not found.",
            )

        if str(emergency.assigned_driver_id) != str(driver.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the assigned driver can update this trip status.",
            )

        previous_status = emergency.status
        expected_next = allowed_transitions.get(previous_status)
        if not expected_next or target != expected_next:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Invalid trip status transition from '{previous_status}' to '{target}'.",
            )

        now = datetime.now(timezone.utc)
        emergency.status = target
        if target == EmergencyStatus.COMPLETED.value:
            emergency.completed_at = now
            emergency.current_candidate_driver_id = None
            emergency.response_deadline = None
            if driver.duty_status == DutyStatus.ONLINE.value:
                driver.availability_status = AvailabilityStatus.AVAILABLE.value
            driver.updated_at = now

        await db.commit()
        await db.refresh(emergency)

        payload = {
            "requestId": request_id_str,
            "emergencyId": request_id_str,
            "previousStatus": previous_status,
            "status": target,
            "updatedAt": now.isoformat(),
        }
        await ws_manager.send_event_to_driver(
            driver_id=driver.id,
            event_type="REQUEST_UPDATE",
            data=payload,
        )

        patient_event = (
            "EMERGENCY_COMPLETED"
            if target == EmergencyStatus.COMPLETED.value
            else "AMBULANCE_ARRIVED"
            if target == EmergencyStatus.ARRIVED.value
            else "STATUS_CHANGED"
        )
        await ws_manager.send_event_to_patient(key=request_id_str, event_type=patient_event, data=payload)
        if emergency.patient_id:
            await ws_manager.send_event_to_patient(
                key=emergency.patient_id, event_type=patient_event, data=payload
            )

        return emergency, previous_status
