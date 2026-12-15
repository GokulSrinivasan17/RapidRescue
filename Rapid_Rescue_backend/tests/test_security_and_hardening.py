import io
import uuid

import httpx
import pytest
from PIL import Image
from sqlalchemy import delete, func, select
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.database.database import AsyncSessionLocal, engine
from app.main import app
from app.models.driver import AvailabilityStatus, Driver, DutyStatus, VerificationStatus
from app.models.emergency import Emergency, EmergencyStatus
from app.utils.rate_limiter import auth_rate_limiter, emergency_rate_limiter
from app.utils.security import create_access_token


def _dummy_jpeg_bytes() -> bytes:
    img = Image.new("RGB", (64, 64), color=(200, 40, 40))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


@pytest.mark.asyncio
async def test_rest_emergency_ownership_and_error_envelope():
    uid = uuid.uuid4().hex[:8]
    patient_a = f"PAT-A-{uid}"
    patient_b = f"PAT-B-{uid}"
    driver_assigned = f"DRV-OWN-{uid}"
    driver_other = f"DRV-OTH-{uid}"
    emergency_id = uuid.uuid4()

    async with AsyncSessionLocal() as db:
        db.add(
            Driver(
                id=driver_assigned,
                full_name="Assigned Driver",
                mobile_number=f"94{uuid.uuid4().int % 100000000:08d}",
                email=f"assigned_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.BUSY.value,
            )
        )
        db.add(
            Emergency(
                id=emergency_id,
                patient_id=patient_a,
                front_photo_path="uploads/front.jpg",
                rear_photo_path="uploads/rear.jpg",
                latitude=12.97,
                longitude=77.59,
                accuracy=5.0,
                status=EmergencyStatus.ACCEPTED.value,
                assigned_driver_id=driver_assigned,
            )
        )
        await db.commit()

    tok_pat_a = create_access_token({"sub": patient_a, "patient_id": patient_a, "role": "PATIENT"})
    tok_pat_b = create_access_token({"sub": patient_b, "patient_id": patient_b, "role": "PATIENT"})
    tok_drv_assigned = create_access_token({"sub": driver_assigned, "driver_id": driver_assigned, "role": "DRIVER"})
    tok_drv_other = create_access_token({"sub": driver_other, "driver_id": driver_other, "role": "DRIVER"})

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # Unauthenticated -> 401 with {code, message, details}
            unauth = await client.get(f"/api/v1/emergencies/{emergency_id}")
            assert unauth.status_code == 401
            body = unauth.json()
            assert body["code"] == "HTTP_401"
            assert "message" in body
            assert "details" in body

            # Forbidden patient -> 403 on GET and POST /cancel
            forb_get = await client.get(
                f"/api/v1/emergencies/{emergency_id}",
                headers={"Authorization": f"Bearer {tok_pat_b}"},
            )
            assert forb_get.status_code == 403

            forb_cancel = await client.post(
                f"/api/v1/emergencies/{emergency_id}/cancel",
                headers={"Authorization": f"Bearer {tok_pat_b}"},
            )
            assert forb_cancel.status_code == 403

            # Unrelated driver -> 403 on GET
            forb_drv = await client.get(
                f"/api/v1/emergencies/{emergency_id}",
                headers={"Authorization": f"Bearer {tok_drv_other}"},
            )
            assert forb_drv.status_code == 403

            # Assigned driver -> 200 on GET, 403 on cancel
            ok_drv = await client.get(
                f"/api/v1/emergencies/{emergency_id}",
                headers={"Authorization": f"Bearer {tok_drv_assigned}"},
            )
            assert ok_drv.status_code == 200

            forb_drv_cancel = await client.post(
                f"/api/v1/emergencies/{emergency_id}/cancel",
                headers={"Authorization": f"Bearer {tok_drv_assigned}"},
            )
            assert forb_drv_cancel.status_code == 403

            # Owner patient -> 200 on GET and POST /cancel
            ok_pat = await client.get(
                f"/api/v1/emergencies/{emergency_id}",
                headers={"Authorization": f"Bearer {tok_pat_a}"},
            )
            assert ok_pat.status_code == 200

            ok_cancel = await client.post(
                f"/api/v1/emergencies/{emergency_id}/cancel",
                headers={"Authorization": f"Bearer {tok_pat_a}"},
            )
            assert ok_cancel.status_code == 200
    finally:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Emergency).where(Emergency.id == emergency_id))
            await db.execute(delete(Driver).where(Driver.id == driver_assigned))
            await db.commit()


@pytest.mark.asyncio
async def test_websocket_patient_and_driver_ownership_and_heartbeat():
    uid = uuid.uuid4().hex[:8]
    patient_a = f"PAT-WSA-{uid}"
    patient_b = f"PAT-WSB-{uid}"
    driver_assigned = f"DRV-WSA-{uid}"
    driver_other = f"DRV-WSB-{uid}"
    emergency_id = uuid.uuid4()

    async with AsyncSessionLocal() as db:
        db.add_all([
            Driver(
                id=driver_assigned,
                full_name="WS Driver A",
                mobile_number=f"95{uuid.uuid4().int % 100000000:08d}",
                email=f"wsa_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.BUSY.value,
            ),
            Driver(
                id=driver_other,
                full_name="WS Driver B",
                mobile_number=f"96{uuid.uuid4().int % 100000000:08d}",
                email=f"wsb_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.AVAILABLE.value,
            ),
        ])
        await db.commit()
        db.add(
            Emergency(
                id=emergency_id,
                patient_id=patient_a,
                front_photo_path="uploads/front.jpg",
                rear_photo_path="uploads/rear.jpg",
                latitude=12.97,
                longitude=77.59,
                accuracy=5.0,
                status=EmergencyStatus.ACCEPTED.value,
                assigned_driver_id=driver_assigned,
            )
        )
        await db.commit()

    tok_pat_a = create_access_token({"sub": patient_a, "patient_id": patient_a, "role": "PATIENT"})
    tok_pat_b = create_access_token({"sub": patient_b, "patient_id": patient_b, "role": "PATIENT"})
    tok_drv_a = create_access_token({"sub": driver_assigned, "driver_id": driver_assigned, "role": "DRIVER"})
    tok_drv_b = create_access_token({"sub": driver_other, "driver_id": driver_other, "role": "DRIVER"})

    try:
        await engine.dispose()
        with TestClient(app) as client:
            # Allowed patient WS + PING/PONG
            with client.websocket_connect(f"/ws/patient?emergency_id={emergency_id}&token={tok_pat_a}") as ws:
                first = ws.receive_json()
                assert first["event"] == "EMERGENCY_SEARCHING"
                ws.send_text("PING")
                pong = ws.receive_json()
                assert pong["event"] == "PONG"

            # Forbidden patient WS -> closed with 1008
            with pytest.raises(WebSocketDisconnect) as exc_info:
                with client.websocket_connect(f"/ws/patient?emergency_id={emergency_id}&token={tok_pat_b}") as ws:
                    ws.receive_text()
            assert exc_info.value.code == 1008

            # Allowed assigned driver WS + PING/PONG
            with client.websocket_connect(f"/ws/driver?emergency_id={emergency_id}&token={tok_drv_a}") as ws:
                ws.send_text("PING")
                pong = ws.receive_json()
                assert pong["event"] == "PONG"

            # Forbidden unassigned driver WS -> closed with 1008
            with pytest.raises(WebSocketDisconnect) as exc_drv:
                with client.websocket_connect(f"/ws/driver?emergency_id={emergency_id}&token={tok_drv_b}") as ws:
                    ws.receive_text()
            assert exc_drv.value.code == 1008
    finally:
        await engine.dispose()
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Emergency).where(Emergency.id == emergency_id))
            await db.execute(delete(Driver).where(Driver.id.in_([driver_assigned, driver_other])))
            await db.commit()


@pytest.mark.asyncio
async def test_post_emergency_idempotency_key_prevents_duplicates():
    emergency_rate_limiter.reset()
    uid = uuid.uuid4().hex[:8]
    patient_id = f"PAT-IDEM-{uid}"
    idem_key = f"sos-key-{uid}"
    img = _dummy_jpeg_bytes()

    created_id = None
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            payload = {
                "latitude": "12.9716",
                "longitude": "77.5946",
                "accuracy": "6.0",
                "patient_id": patient_id,
                "priority": "CRITICAL",
            }
            files1 = {
                "front_photo": ("front.jpg", img, "image/jpeg"),
                "rear_photo": ("rear.jpg", img, "image/jpeg"),
            }
            res1 = await client.post(
                "/api/v1/emergencies",
                data=payload,
                files=files1,
                headers={"Idempotency-Key": idem_key},
            )
            assert res1.status_code == 201, res1.text
            created_id = res1.json()["emergency_id"]

            files2 = {
                "front_photo": ("front.jpg", img, "image/jpeg"),
                "rear_photo": ("rear.jpg", img, "image/jpeg"),
            }
            res2 = await client.post(
                "/api/v1/emergencies",
                data=payload,
                files=files2,
                headers={"Idempotency-Key": idem_key},
            )
            assert res2.status_code == 201, res2.text
            assert res2.json()["emergency_id"] == created_id

        async with AsyncSessionLocal() as db:
            count = (
                await db.execute(select(func.count()).select_from(Emergency).where(Emergency.patient_id == patient_id))
            ).scalar_one()
            assert count == 1
    finally:
        if created_id:
            async with AsyncSessionLocal() as db:
                await db.execute(delete(Emergency).where(Emergency.id == uuid.UUID(created_id)))
                await db.commit()


@pytest.mark.asyncio
async def test_health_keepalive_and_rate_limiter_envelope():
    auth_rate_limiter.reset()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        h = await client.get("/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        # Trigger rate limit on auth route (20/min)
        last_res = None
        for _ in range(21):
            last_res = await client.post(
                "/api/v1/auth/login",
                json={"identifier": "0000000000", "password": "wrong"},
            )
        assert last_res is not None
        assert last_res.status_code == 429
        err = last_res.json()
        assert err["code"] == "HTTP_429"
        assert "message" in err
        assert "details" in err
    auth_rate_limiter.reset()


def test_settings_require_secret_key_from_env():
    from pydantic import ValidationError
    from app.database.database import Settings

    with pytest.raises(ValidationError):
        Settings(_env_file=None, DATABASE_URL="postgresql://localhost/test")
