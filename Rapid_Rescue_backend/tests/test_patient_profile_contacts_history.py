import uuid

import httpx
import pytest
from sqlalchemy import delete

from app.database.database import AsyncSessionLocal
from app.main import app
from app.models.emergency import Emergency
from app.models.patient import Patient, PatientEmergencyContact
from app.utils.rate_limiter import auth_rate_limiter, emergency_rate_limiter


@pytest.mark.asyncio
async def test_patient_medical_profile_contacts_and_history():
    auth_rate_limiter.reset()
    emergency_rate_limiter.reset()

    uid = uuid.uuid4().hex[:8]
    mobile = f"97{uuid.uuid4().int % 100000000:08d}"
    email = f"med_{uid}@example.com"
    patient_id = None
    created_emergency_id = None

    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            reg = await client.post(
                "/api/v1/auth/patient/register",
                json={
                    "fullName": "Medical Profile Patient",
                    "mobileNumber": mobile,
                    "email": email,
                    "password": "Password123!",
                },
            )
            assert reg.status_code == 201, reg.text
            login = await client.post(
                "/api/v1/auth/patient/login",
                json={"identifier": mobile, "password": "Password123!"},
            )
            assert login.status_code == 200, login.text
            token = login.json()["token"]
            patient_id = login.json()["patientId"]
            headers = {"Authorization": f"Bearer {token}"}

            # Update medical profile (blood group, allergies, conditions)
            patch = await client.patch(
                "/api/v1/patients/me",
                json={
                    "bloodGroup": "O+",
                    "allergies": "Penicillin",
                    "medicalConditions": "Asthma",
                },
                headers=headers,
            )
            assert patch.status_code == 200, patch.text
            p_json = patch.json()
            assert p_json["bloodGroup"] == "O+"
            assert p_json["allergies"] == "Penicillin"
            assert p_json["medicalConditions"] == "Asthma"

            # Add emergency contact
            add_c = await client.post(
                "/api/v1/patients/me/contacts",
                json={
                    "name": "Priya Nair",
                    "relationship": "Sister",
                    "mobileNumber": "9876501234",
                    "notifyOnSos": True,
                },
                headers=headers,
            )
            assert add_c.status_code == 201, add_c.text
            contact_id = add_c.json()["id"]

            list_c = await client.get("/api/v1/patients/me/contacts", headers=headers)
            assert list_c.status_code == 200
            assert len(list_c.json()) == 1
            assert list_c.json()[0]["name"] == "Priya Nair"

            # Create SOS -> notified_contacts == 1 and appears in history
            front_img = ("front.jpg", b"\xFF\xD8\xFF\xE0dummy_front_bytes", "image/jpeg")
            rear_img = ("rear.jpg", b"\xFF\xD8\xFF\xE0dummy_rear_bytes", "image/jpeg")
            sos = await client.post(
                "/api/v1/emergencies",
                data={"latitude": "12.9716", "longitude": "77.5946", "accuracy": "5.0"},
                files={"front_photo": front_img, "rear_photo": rear_img},
                headers=headers,
            )
            assert sos.status_code == 201, sos.text
            assert sos.json()["notified_contacts"] == 1
            created_emergency_id = sos.json()["emergency_id"]

            hist = await client.get("/api/v1/patients/me/emergencies", headers=headers)
            assert hist.status_code == 200
            emergencies = hist.json()["emergencies"]
            assert any(item["id"] == created_emergency_id for item in emergencies)

            # Delete contact
            del_c = await client.delete(f"/api/v1/patients/me/contacts/{contact_id}", headers=headers)
            assert del_c.status_code == 200
    finally:
        async with AsyncSessionLocal() as db:
            if created_emergency_id:
                await db.execute(delete(Emergency).where(Emergency.id == uuid.UUID(created_emergency_id)))
            if patient_id:
                pat_uuid = uuid.UUID(patient_id)
                await db.execute(delete(PatientEmergencyContact).where(PatientEmergencyContact.patient_id == pat_uuid))
                await db.execute(delete(Patient).where(Patient.id == pat_uuid))
            await db.commit()
