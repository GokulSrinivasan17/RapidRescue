import asyncio
import io
import uuid
from datetime import datetime, timezone

import httpx
import pytest
from PIL import Image
from sqlalchemy import delete, select
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.database.database import AsyncSessionLocal, engine
from app.main import app
from app.models.driver import AvailabilityStatus, Driver, DutyStatus, VerificationStatus
from app.models.driver_location import DriverLocation
from app.models.emergency import Emergency, EmergencyStatus
from app.models.emergency_response import EmergencyResponse
from app.models.telemetry import ETAPredictionLog
from app.services.dispatch_service import DispatchService
from app.services.routing_service import OSRMProvider, RouteResult, RoutingProvider, RoutingService
from app.utils.rate_limiter import emergency_rate_limiter
from app.utils.security import create_access_token


class _StubRouter(RoutingProvider):
    async def get_route(self, o_lat: float, o_lon: float, d_lat: float, d_lon: float):
        return RouteResult(
            distance_km=1.8,
            duration_minutes=4.0,
            geometry=[[o_lat, o_lon], [d_lat, d_lon]],
            provider="OSRM",
        )


def _jpeg_bytes() -> bytes:
    img = Image.new("RGB", (64, 64), color=(180, 30, 30))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


@pytest.mark.asyncio
async def test_full_sos_to_completion_and_concurrent_accepts():
    emergency_rate_limiter.reset()
    RoutingService.set_provider(_StubRouter())
    uid = uuid.uuid4().hex[:8]
    drv_a_id = f"DRV-CA-{uid}"
    drv_b_id = f"DRV-CB-{uid}"
    patient_id = f"PAT-LC-{uid}"
    em_id: str | None = None

    async with AsyncSessionLocal() as db:
        db.add_all([
            Driver(
                id=drv_a_id,
                full_name="Concurrent Driver A",
                mobile_number=f"81{uuid.uuid4().int % 100000000:08d}",
                email=f"ca_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.AVAILABLE.value,
            ),
            Driver(
                id=drv_b_id,
                full_name="Concurrent Driver B",
                mobile_number=f"82{uuid.uuid4().int % 100000000:08d}",
                email=f"cb_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.AVAILABLE.value,
            ),
        ])
        await db.commit()
        db.add_all([
            DriverLocation(
                driver_id=drv_a_id,
                latitude=12.97161,
                longitude=77.59461,
                accuracy_meters=5.0,
                recorded_at=datetime.now(timezone.utc),
            ),
            DriverLocation(
                driver_id=drv_b_id,
                latitude=12.97165,
                longitude=77.59465,
                accuracy_meters=5.0,
                recorded_at=datetime.now(timezone.utc),
            ),
        ])
        await db.commit()

    tok_a = create_access_token({"sub": drv_a_id, "driver_id": drv_a_id, "role": "DRIVER"})
    tok_b = create_access_token({"sub": drv_b_id, "driver_id": drv_b_id, "role": "DRIVER"})
    tok_pat = create_access_token({"sub": patient_id, "patient_id": patient_id, "role": "PATIENT"})

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            img = _jpeg_bytes()
            sos = await client.post(
                "/api/v1/emergencies",
                data={
                    "latitude": "12.9716",
                    "longitude": "77.5946",
                    "accuracy": "5.0",
                    "patient_id": patient_id,
                },
                files={
                    "front_photo": ("front.jpg", img, "image/jpeg"),
                    "rear_photo": ("rear.jpg", img, "image/jpeg"),
                },
            )
            assert sos.status_code == 201, sos.text
            em_id = sos.json()["emergency_id"]

            # Test REJECT cascade -> next candidate
            async with AsyncSessionLocal() as db:
                em_row = (await db.execute(select(Emergency).where(Emergency.id == uuid.UUID(em_id)))).scalar_one()
                first_cand = em_row.current_candidate_driver_id
                first_tok = tok_a if first_cand == drv_a_id else tok_b
                second_tok = tok_b if first_cand == drv_a_id else tok_a

            rej = await client.post(
                "/api/v1/dispatch/respond",
                json={"requestId": em_id, "action": "REJECT"},
                headers={"Authorization": f"Bearer {first_tok}"},
            )
            assert rej.status_code == 200

            # Concurrent accepts from both drivers -> at most one 200, other 409
            r1, r2 = await asyncio.gather(
                client.post(
                    "/api/v1/dispatch/respond",
                    json={"requestId": em_id, "action": "ACCEPT"},
                    headers={"Authorization": f"Bearer {second_tok}"},
                ),
                client.post(
                    "/api/v1/dispatch/respond",
                    json={"requestId": em_id, "action": "ACCEPT"},
                    headers={"Authorization": f"Bearer {first_tok}"},
                ),
            )
            codes = sorted([r1.status_code, r2.status_code])
            assert codes == [200, 409], f"Expected [200, 409], got {codes}"

            winner_tok = second_tok if r1.status_code == 200 else first_tok

            # Complete full trip state machine
            for step in ["IN_PROGRESS", "ARRIVED", "PATIENT_PICKED", "COMPLETED"]:
                tr = await client.post(
                    "/api/v1/dispatch/trip-status",
                    json={"requestId": em_id, "status": step},
                    headers={"Authorization": f"Bearer {winner_tok}"},
                )
                assert tr.status_code == 200, tr.text

            # Verify final DB state
            final_em = await client.get(
                f"/api/v1/emergencies/{em_id}",
                headers={"Authorization": f"Bearer {tok_pat}"},
            )
            assert final_em.status_code == 200
            assert final_em.json()["status"] == "COMPLETED"
    finally:
        RoutingService.set_provider(OSRMProvider())
        async with AsyncSessionLocal() as db:
            if em_id:
                em_uuid = uuid.UUID(em_id)
                await db.execute(delete(ETAPredictionLog).where(ETAPredictionLog.emergency_id == em_uuid))
                await db.execute(delete(EmergencyResponse).where(EmergencyResponse.request_id == em_id))
                await db.execute(delete(Emergency).where(Emergency.id == em_uuid))
            await db.execute(delete(DriverLocation).where(DriverLocation.driver_id.in_([drv_a_id, drv_b_id])))
            await db.execute(delete(Driver).where(Driver.id.in_([drv_a_id, drv_b_id])))
            await db.commit()


@pytest.mark.asyncio
async def test_dispatch_error_branches_and_ws_auth_failures():
    uid = uuid.uuid4().hex[:8]
    drv_id = f"DRV-EB-{uid}"

    async with AsyncSessionLocal() as db:
        db.add(
            Driver(
                id=drv_id,
                full_name="Error Branch Driver",
                mobile_number=f"83{uuid.uuid4().int % 100000000:08d}",
                email=f"eb_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.AVAILABLE.value,
            )
        )
        await db.commit()

    tok_drv = create_access_token({"sub": drv_id, "driver_id": drv_id, "role": "DRIVER"})

    try:
        async with AsyncSessionLocal() as db:
            # Invalid UUIDs / actions / not-found branches in DispatchService
            assert await DispatchService.dispatch_to_next_candidate(db, "not-a-uuid") is None
            assert await DispatchService.dispatch_to_next_candidate(db, str(uuid.uuid4())) is None

            from fastapi import HTTPException

            with pytest.raises(HTTPException) as bad_act:
                await DispatchService.respond_to_dispatch(db, Driver(id=drv_id), str(uuid.uuid4()), "INVALID")
            assert bad_act.value.status_code == 400

            with pytest.raises(HTTPException) as bad_uuid:
                await DispatchService.respond_to_dispatch(db, Driver(id=drv_id), "bad-uuid", "ACCEPT")
            assert bad_uuid.value.status_code == 400

            with pytest.raises(HTTPException) as not_found:
                await DispatchService.respond_to_dispatch(db, Driver(id=drv_id), str(uuid.uuid4()), "ACCEPT")
            assert not_found.value.status_code == 404

            with pytest.raises(HTTPException) as comp_bad:
                await DispatchService.complete_incident(db, Driver(id=drv_id), "bad-uuid")
            assert comp_bad.value.status_code == 400

            with pytest.raises(HTTPException) as comp_nf:
                await DispatchService.complete_incident(db, Driver(id=drv_id), str(uuid.uuid4()))
            assert comp_nf.value.status_code == 404

        # WS auth failure matrix (missing token, invalid token, wrong role)
        await engine.dispose()
        with TestClient(app) as client:
            for url in [
                "/ws/driver",
                "/ws/driver?token=invalid.jwt.here",
                f"/ws/driver?token={create_access_token({'sub': 'P1', 'role': 'PATIENT'})}",
                "/ws/patient?emergency_id=11111111-1111-1111-1111-111111111111",
                f"/ws/patient?emergency_id=11111111-1111-1111-1111-111111111111&token={tok_drv}",
                "/ws/admin",
                f"/ws/admin?token={tok_drv}",
            ]:
                with pytest.raises(WebSocketDisconnect) as exc_info:
                    with client.websocket_connect(url) as ws:
                        ws.receive_text()
                assert exc_info.value.code == 1008
    finally:
        await engine.dispose()
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Driver).where(Driver.id == drv_id))
            await db.commit()
