import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx
import pytest
from sqlalchemy import delete, select
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.database.database import AsyncSessionLocal, engine
from app.main import app
from app.models.ambulance import Ambulance
from app.models.driver import AvailabilityStatus, Driver, DutyStatus, VerificationStatus
from app.models.driver_location import DriverLocation
from app.models.emergency import Emergency, EmergencyStatus
from app.models.emergency_response import EmergencyResponse
from app.models.telemetry import DevicePushToken, ETAPredictionLog
from app.services.dispatch_service import DispatchService
from app.services.push_service import PushClient, PushService
from app.services.routing_service import OSRMProvider, RouteResult, RoutingProvider, RoutingService
from app.utils.security import create_access_token


class MockPushClient(PushClient):
    def __init__(self) -> None:
        self.sent_batches: List[List[Dict[str, Any]]] = []

    async def send_messages(self, messages: List[Dict[str, Any]]) -> bool:
        self.sent_batches.append(messages)
        return True


class MockRoutingProvider(RoutingProvider):
    def __init__(
        self,
        eta_by_origin_lat: Optional[Dict[float, float]] = None,
        default_eta: float = 6.5,
        fail: bool = False,
    ):
        self.eta_by_origin_lat = eta_by_origin_lat or {}
        self.default_eta = default_eta
        self.fail = fail
        self.calls = 0

    async def get_route(
        self,
        origin_lat: float,
        origin_lon: float,
        dest_lat: float,
        dest_lon: float,
    ) -> Optional[RouteResult]:
        self.calls += 1
        if self.fail:
            return None
        eta = self.eta_by_origin_lat.get(round(origin_lat, 5), self.default_eta)
        return RouteResult(
            distance_km=2.4,
            duration_minutes=eta,
            geometry=[[origin_lat, origin_lon], [12.973, 77.596], [dest_lat, dest_lon]],
            provider="OSRM",
        )


@pytest.mark.asyncio
async def test_push_token_registration_and_mocked_push_delivery():
    uid = uuid.uuid4().hex[:8]
    drv_id = f"DRV-PUSH-{uid}"
    tok_drv = create_access_token({"sub": drv_id, "driver_id": drv_id, "role": "DRIVER"})
    mock_push = MockPushClient()
    PushService.set_client(mock_push)

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            res = await client.post(
                "/api/v1/devices/push-token",
                json={"token": f"ExponentPushToken[test-{uid}]", "platform": "android"},
                headers={"Authorization": f"Bearer {tok_drv}"},
            )
            assert res.status_code == 201, res.text

        async with AsyncSessionLocal() as db:
            sent_count = await PushService.send_to_user(
                db=db,
                user_id=drv_id,
                role="DRIVER",
                title="Test Dispatch",
                body="Patient 2km away",
                data={"emergencyId": "em-1"},
            )
            assert sent_count == 1
            assert len(mock_push.sent_batches) == 1
            assert mock_push.sent_batches[0][0]["priority"] == "high"
            assert mock_push.sent_batches[0][0]["channelId"] == "emergency_high"

            # Graceful fallback when token is missing
            missing_count = await PushService.send_to_user(
                db=db,
                user_id="NONEXISTENT-USER",
                role="PATIENT",
                title="Missing",
                body="No token",
            )
            assert missing_count == 0
    finally:
        PushService.set_client(PushClient())
        async with AsyncSessionLocal() as db:
            await db.execute(delete(DevicePushToken).where(DevicePushToken.user_id == drv_id))
            await db.commit()


@pytest.mark.asyncio
async def test_routing_service_caching_and_fallback():
    provider = MockRoutingProvider()
    RoutingService.set_provider(provider)
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r1 = await client.get(
                "/api/v1/routing/route",
                params={"origin_lat": 12.9716, "origin_lon": 77.5946, "dest_lat": 12.98, "dest_lon": 77.60},
            )
            assert r1.status_code == 200
            assert r1.json()["provider"] == "OSRM"
            assert len(r1.json()["geometry"]) == 3

            # Second call hits cache
            r2 = await client.get(
                "/api/v1/routing/route",
                params={"origin_lat": 12.9716, "origin_lon": 77.5946, "dest_lat": 12.98, "dest_lon": 77.60},
            )
            assert r2.status_code == 200
            assert provider.calls == 1

        # Fallback when OSRM fails
        RoutingService.set_provider(MockRoutingProvider(fail=True))
        fb = await RoutingService.get_route(12.9716, 77.5946, 12.98, 77.60)
        assert fb.provider == "ML_FALLBACK"
        assert len(fb.geometry) == 2
    finally:
        RoutingService.set_provider(OSRMProvider())


@pytest.mark.asyncio
async def test_smarter_dispatch_route_eta_ranking_and_unassigned_fallback():
    uid = uuid.uuid4().hex[:8]
    drv_slow_id = f"DRV-SLOW-{uid}"
    drv_fast_id = f"DRV-FAST-{uid}"
    drv_extra_id = f"DRV-EXTRA-{uid}"
    admin_id = f"ADM-PUSH-{uid}"
    em_id = uuid.uuid4()

    mock_push = MockPushClient()
    PushService.set_client(mock_push)
    RoutingService.set_provider(
        MockRoutingProvider(eta_by_origin_lat={12.9716: 14.0, 12.9717: 4.0}, default_eta=999.0)
    )

    async with AsyncSessionLocal() as db:
        db.add_all([
            Driver(
                id=drv_slow_id,
                full_name="Slow Route Driver",
                mobile_number=f"901{uuid.uuid4().int % 10000000:07d}",
                email=f"slow_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.AVAILABLE.value,
            ),
            Driver(
                id=drv_fast_id,
                full_name="Fast Route Driver",
                mobile_number=f"902{uuid.uuid4().int % 10000000:07d}",
                email=f"fast_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.AVAILABLE.value,
            ),
            Driver(
                id=drv_extra_id,
                full_name="Extra Driver",
                mobile_number=f"903{uuid.uuid4().int % 10000000:07d}",
                email=f"extra_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.OFFLINE.value,
                availability_status=AvailabilityStatus.UNAVAILABLE.value,
            ),
        ])
        await db.commit()
        db.add_all([
            DriverLocation(
                driver_id=drv_slow_id,
                latitude=12.9716,
                longitude=77.5946,
                accuracy_meters=5.0,
                recorded_at=datetime.now(timezone.utc),
            ),
            DriverLocation(
                driver_id=drv_fast_id,
                latitude=12.9717,
                longitude=77.5947,
                accuracy_meters=5.0,
                recorded_at=datetime.now(timezone.utc),
            ),
            Emergency(
                id=em_id,
                patient_id=f"PAT-SD-{uid}",
                front_photo_path="uploads/f.jpg",
                rear_photo_path="uploads/r.jpg",
                latitude=12.9716,
                longitude=77.5946,
                accuracy=5.0,
                status=EmergencyStatus.SEARCHING.value,
                priority="CRITICAL",
            ),
            DevicePushToken(
                user_id=admin_id,
                role="ADMIN",
                token=f"ExponentPushToken[adm-{uid}]",
                platform="android",
                is_active=True,
            ),
        ])
        await db.commit()

    try:
        async with AsyncSessionLocal() as db:
            offer1 = await DispatchService.dispatch_to_next_candidate(db, str(em_id))
            assert offer1 is not None
            # Faster route-ETA driver (4.0 min) beats closer straight-line driver (14.0 min)
            assert offer1["driver_id"] == drv_fast_id

            # Record 3 REJECT responses -> triggers MAX_DISPATCH_ATTEMPTS (3) UNASSIGNED + Admin push
            db.add_all([
                EmergencyResponse(request_id=str(em_id), driver_id=drv_fast_id, action="REJECT"),
                EmergencyResponse(request_id=str(em_id), driver_id=drv_slow_id, action="REJECT"),
                EmergencyResponse(request_id=str(em_id), driver_id=drv_extra_id, action="REJECT"),
            ])
            await db.commit()

            offer2 = await DispatchService.dispatch_to_next_candidate(db, str(em_id))
            assert offer2 is None

            em_row = (await db.execute(select(Emergency).where(Emergency.id == em_id))).scalar_one()
            assert em_row.status == EmergencyStatus.UNASSIGNED.value
            assert any("Unassigned Emergency Alert" in m["title"] for batch in mock_push.sent_batches for m in batch)
    finally:
        PushService.set_client(PushClient())
        RoutingService.set_provider(OSRMProvider())
        async with AsyncSessionLocal() as db:
            await db.execute(delete(ETAPredictionLog).where(ETAPredictionLog.emergency_id == em_id))
            await db.execute(delete(EmergencyResponse).where(EmergencyResponse.request_id == str(em_id)))
            await db.execute(delete(Emergency).where(Emergency.id == em_id))
            await db.execute(delete(DriverLocation).where(DriverLocation.driver_id.in_([drv_slow_id, drv_fast_id])))
            await db.execute(delete(Driver).where(Driver.id.in_([drv_slow_id, drv_fast_id, drv_extra_id])))
            await db.execute(delete(DevicePushToken).where(DevicePushToken.user_id == admin_id))
            await db.commit()


@pytest.mark.asyncio
async def test_admin_live_fleet_reports_audit_retention_and_ws():
    uid = uuid.uuid4().hex[:8]
    tok_admin = create_access_token({"sub": "ADM-1001", "admin_id": "ADM-1001", "role": "ADMIN"})
    tok_drv = create_access_token({"sub": f"DRV-{uid}", "driver_id": f"DRV-{uid}", "role": "DRIVER"})
    headers = {"Authorization": f"Bearer {tok_admin}"}
    amb_id = None

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            ov = await client.get("/api/v1/admin/live-overview", headers=headers)
            assert ov.status_code == 200
            assert "kpis" in ov.json()

            ems = await client.get("/api/v1/admin/emergencies", params={"limit": 10, "offset": 0}, headers=headers)
            assert ems.status_code == 200
            assert "total" in ems.json()

            reg_amb = await client.post(
                "/api/v1/admin/ambulances",
                json={"registrationNumber": f"KA-99-TST-{uid[:4].upper()}", "ambulanceType": "ALS"},
                headers=headers,
            )
            assert reg_amb.status_code == 201, reg_amb.text
            amb_id = reg_amb.json()["ambulance"]["id"]

            upd_amb = await client.patch(
                f"/api/v1/admin/ambulances/{amb_id}",
                json={"availabilityStatus": "IN_MAINTENANCE"},
                headers=headers,
            )
            assert upd_amb.status_code == 200
            assert upd_amb.json()["ambulance"]["availabilityStatus"] == "IN_MAINTENANCE"

            logs = await client.get("/api/v1/admin/audit-logs", headers=headers)
            assert logs.status_code == 200

            csv_rep = await client.get(
                "/api/v1/admin/reports/export",
                params={"type": "emergencies", "format": "csv"},
                headers=headers,
            )
            assert csv_rep.status_code == 200
            assert "text/csv" in csv_rep.headers["content-type"]

            pdf_rep = await client.get(
                "/api/v1/admin/reports/export",
                params={"type": "drivers", "format": "pdf"},
                headers=headers,
            )
            assert pdf_rep.status_code == 200
            assert "RapidRescue Drivers Report" in pdf_rep.text

            clean = await client.post(
                "/api/v1/admin/maintenance/cleanup-locations",
                params={"retention_days": 365},
                headers=headers,
            )
            assert clean.status_code == 200
            assert clean.json()["success"] is True

        await engine.dispose()
        with TestClient(app) as ws_client:
            with ws_client.websocket_connect(f"/ws/admin?token={tok_admin}") as ws:
                ws.send_text("PING")
                assert ws.receive_json()["event"] == "PONG"

            with pytest.raises(WebSocketDisconnect) as exc_info:
                with ws_client.websocket_connect(f"/ws/admin?token={tok_drv}") as ws:
                    ws.receive_text()
            assert exc_info.value.code == 1008
    finally:
        await engine.dispose()
        if amb_id:
            async with AsyncSessionLocal() as db:
                await db.execute(delete(Ambulance).where(Ambulance.id == amb_id))
                await db.commit()
