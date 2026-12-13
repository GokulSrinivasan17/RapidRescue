import uuid
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from sqlalchemy import delete, select

from app.database.database import AsyncSessionLocal
from app.main import app
from app.models.ambulance import Ambulance
from app.models.driver import AvailabilityStatus, Driver, DutyStatus, VerificationStatus
from app.models.driver_location import DriverLocation
from app.models.emergency import Emergency, EmergencyStatus
from app.models.emergency_response import EmergencyResponse
from app.utils.security import create_access_token


@pytest.mark.asyncio
async def test_duplicate_dispatch_accept_returns_409_conflict():
    """
    Verify that once Driver A accepts an emergency, Driver B attempting to accept
    the same emergency is rejected with HTTP 409 Conflict.
    """
    uid = uuid.uuid4().hex[:8]
    driver_a_id = f"DRV-A-{uid}"
    driver_b_id = f"DRV-B-{uid}"
    emergency_id = uuid.uuid4()

    async with AsyncSessionLocal() as db:
        driver_a = Driver(
            id=driver_a_id,
            full_name="Driver Alpha",
            mobile_number=f"91{uuid.uuid4().int % 100000000:08d}",
            email=f"alpha_{uid}@example.com",
            hashed_password="hashed_pw",
            verification_status=VerificationStatus.VERIFIED.value,
            duty_status=DutyStatus.ONLINE.value,
            availability_status=AvailabilityStatus.AVAILABLE.value,
        )
        driver_b = Driver(
            id=driver_b_id,
            full_name="Driver Beta",
            mobile_number=f"92{uuid.uuid4().int % 100000000:08d}",
            email=f"beta_{uid}@example.com",
            hashed_password="hashed_pw",
            verification_status=VerificationStatus.VERIFIED.value,
            duty_status=DutyStatus.ONLINE.value,
            availability_status=AvailabilityStatus.AVAILABLE.value,
        )
        emergency = Emergency(
            id=emergency_id,
            patient_id=f"PAT-{uid}",
            latitude=12.9716,
            longitude=77.5946,
            accuracy=5.0,
            front_photo_path="uploads/front_test.jpg",
            rear_photo_path="uploads/rear_test.jpg",
            status=EmergencyStatus.SEARCHING.value,
            priority="CRITICAL",
            current_candidate_driver_id=driver_a_id,
        )
        db.add_all([driver_a, driver_b, emergency])
        await db.commit()

    token_a = create_access_token({"sub": driver_a_id, "driver_id": driver_a_id, "role": "DRIVER"})
    token_b = create_access_token({"sub": driver_b_id, "driver_id": driver_b_id, "role": "DRIVER"})

    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            res_a = await client.post(
                "/api/v1/dispatch/respond",
                json={"requestId": str(emergency_id), "action": "ACCEPT"},
                headers={"Authorization": f"Bearer {token_a}"},
            )
            assert res_a.status_code == 200, res_a.text

            res_b = await client.post(
                "/api/v1/dispatch/respond",
                json={"requestId": str(emergency_id), "action": "ACCEPT"},
                headers={"Authorization": f"Bearer {token_b}"},
            )
            assert res_b.status_code == 409, res_b.text
    finally:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(EmergencyResponse).where(EmergencyResponse.request_id == str(emergency_id)))
            await db.execute(delete(Emergency).where(Emergency.id == emergency_id))
            await db.execute(delete(Driver).where(Driver.id.in_([driver_a_id, driver_b_id])))
            await db.commit()


@pytest.mark.asyncio
async def test_driver_location_update_persists_and_broadcasts():
    """
    Verify POST /api/v1/drivers/me/location stores DriverLocation in PostgreSQL
    and broadcasts DRIVER_LOCATION_UPDATE + ETA_UPDATE to the assigned patient.
    """
    uid = uuid.uuid4().hex[:8]
    driver_id = f"DRV-LOC-{uid}"
    ambulance_id = f"AMB-LOC-{uid}"
    emergency_id = uuid.uuid4()

    async with AsyncSessionLocal() as db:
        driver = Driver(
            id=driver_id,
            full_name="Driver Location Test",
            mobile_number=f"93{uuid.uuid4().int % 100000000:08d}",
            email=f"loc_{uid}@example.com",
            hashed_password="hashed_pw",
            verification_status=VerificationStatus.VERIFIED.value,
            duty_status=DutyStatus.ONLINE.value,
            availability_status=AvailabilityStatus.BUSY.value,
        )
        ambulance = Ambulance(
            id=ambulance_id,
            driver_id=driver_id,
            registration_number=f"KA-01-TST-{uid[:4].upper()}",
            ambulance_type="ALS",
        )
        emergency = Emergency(
            id=emergency_id,
            patient_id=f"PAT-LOC-{uid}",
            latitude=12.9800,
            longitude=77.6000,
            accuracy=5.0,
            front_photo_path="uploads/front_test.jpg",
            rear_photo_path="uploads/rear_test.jpg",
            status=EmergencyStatus.ACCEPTED.value,
            assigned_driver_id=driver_id,
            priority="CRITICAL",
        )
        db.add(driver)
        await db.commit()
        db.add_all([ambulance, emergency])
        await db.commit()

    token = create_access_token({"sub": driver_id, "driver_id": driver_id, "role": "DRIVER"})

    try:
        with patch(
            "app.api.location.ws_manager.send_event_to_patient", new_callable=AsyncMock
        ) as mock_ws_send:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client:
                res = await client.post(
                    "/api/v1/drivers/me/location",
                    json={
                        "latitude": 12.9750,
                        "longitude": 77.5970,
                        "accuracy": 4.5,
                        "speed": 11.2,
                        "heading": 90.0,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    },
                    headers={"Authorization": f"Bearer {token}"},
                )

            assert res.status_code == 201, res.text

            sent_events = [call.kwargs.get("event_type") for call in mock_ws_send.call_args_list]
            assert "DRIVER_LOCATION_UPDATE" in sent_events
            assert "ETA_UPDATE" in sent_events

        async with AsyncSessionLocal() as db:
            loc_row = (
                await db.execute(select(DriverLocation).where(DriverLocation.driver_id == driver_id))
            ).scalar_one_or_none()
            assert loc_row is not None
            assert pytest.approx(loc_row.latitude, rel=1e-4) == 12.9750
            assert pytest.approx(loc_row.longitude, rel=1e-4) == 77.5970
    finally:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(DriverLocation).where(DriverLocation.driver_id == driver_id))
            await db.execute(delete(Emergency).where(Emergency.id == emergency_id))
            await db.execute(delete(Ambulance).where(Ambulance.id == ambulance_id))
            await db.execute(delete(Driver).where(Driver.id == driver_id))
            await db.commit()
