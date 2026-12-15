import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import delete

from app.database.database import AsyncSessionLocal
from app.main import app
from app.models.driver import AvailabilityStatus, Driver, DutyStatus, VerificationStatus
from app.models.emergency import Emergency, EmergencyStatus
from app.utils.security import create_access_token


@pytest.mark.asyncio
async def test_trip_state_machine_and_driver_trip_history():
    uid = uuid.uuid4().hex[:8]
    driver_id = f"DRV-SM-{uid}"
    other_driver_id = f"DRV-SM-OTH-{uid}"
    emergency_id = uuid.uuid4()
    accepted_at = datetime.now(timezone.utc) - timedelta(minutes=12)

    async with AsyncSessionLocal() as db:
        db.add_all([
            Driver(
                id=driver_id,
                full_name="State Machine Driver",
                mobile_number=f"98{uuid.uuid4().int % 100000000:08d}",
                email=f"sm_{uid}@example.com",
                hashed_password="pw",
                verification_status=VerificationStatus.VERIFIED.value,
                duty_status=DutyStatus.ONLINE.value,
                availability_status=AvailabilityStatus.BUSY.value,
            ),
            Driver(
                id=other_driver_id,
                full_name="Other Driver",
                mobile_number=f"99{uuid.uuid4().int % 100000000:08d}",
                email=f"smo_{uid}@example.com",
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
                patient_id=f"PAT-SM-{uid}",
                front_photo_path="uploads/front.jpg",
                rear_photo_path="uploads/rear.jpg",
                latitude=12.97,
                longitude=77.59,
                accuracy=5.0,
                status=EmergencyStatus.ACCEPTED.value,
                assigned_driver_id=driver_id,
                accepted_at=accepted_at,
            )
        )
        await db.commit()

    tok = create_access_token({"sub": driver_id, "driver_id": driver_id, "role": "DRIVER"})
    tok_other = create_access_token({"sub": other_driver_id, "driver_id": other_driver_id, "role": "DRIVER"})
    headers = {"Authorization": f"Bearer {tok}"}

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # Invalid skip ACCEPTED -> PATIENT_PICKED must be rejected (409)
            bad = await client.post(
                "/api/v1/dispatch/trip-status",
                json={"requestId": str(emergency_id), "status": "PATIENT_PICKED"},
                headers=headers,
            )
            assert bad.status_code == 409

            # Wrong driver -> 403
            forb = await client.post(
                "/api/v1/dispatch/trip-status",
                json={"requestId": str(emergency_id), "status": "IN_PROGRESS"},
                headers={"Authorization": f"Bearer {tok_other}"},
            )
            assert forb.status_code == 403

            # Valid sequence
            for next_status in ["IN_PROGRESS", "ARRIVED", "PATIENT_PICKED", "COMPLETED"]:
                res = await client.post(
                    "/api/v1/dispatch/trip-status",
                    json={"requestId": str(emergency_id), "status": next_status},
                    headers=headers,
                )
                assert res.status_code == 200, res.text
                assert res.json()["status"] == next_status

            # Trip history returns completed trip with durationMinutes and no earnings
            hist = await client.get("/api/v1/drivers/me/trips", headers=headers)
            assert hist.status_code == 200, hist.text
            trips = hist.json()["trips"]
            matched = [t for t in trips if t["id"] == str(emergency_id)]
            assert len(matched) == 1
            assert matched[0]["status"] == "COMPLETED"
            assert matched[0]["durationMinutes"] >= 1
            assert "earnings" not in matched[0]
    finally:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Emergency).where(Emergency.id == emergency_id))
            await db.execute(delete(Driver).where(Driver.id.in_([driver_id, other_driver_id])))
            await db.commit()
