import uuid
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.database import get_db
from app.models.emergency import Emergency
from app.models.patient import Patient, PatientEmergencyContact
from app.utils.security import get_current_patient
from app.services.patient_service import PatientService
from app.schemas.patient import (
    EmergencyContactCreateSchema,
    EmergencyContactSchema,
    PatientProfileSchema,
    PatientUpdateSchema,
)

router = APIRouter(prefix="/api/v1/patients", tags=["Patients"])


@router.get("/me", response_model=PatientProfileSchema)
async def get_patient_profile(
    current_patient: Patient = Depends(get_current_patient),
):
    return PatientProfileSchema(
        id=str(current_patient.id),
        fullName=current_patient.full_name,
        mobileNumber=current_patient.mobile_number,
        email=current_patient.email,
        address=current_patient.address,
        bloodGroup=current_patient.blood_group,
        allergies=current_patient.allergies,
        medicalConditions=current_patient.medical_conditions,
        emergencyContactName=current_patient.emergency_contact_name,
        emergencyContactRelationship=current_patient.emergency_contact_relationship,
        emergencyContactMobile=current_patient.emergency_contact_mobile,
        createdAt=current_patient.created_at.isoformat(),
    )


@router.patch("/me", response_model=PatientProfileSchema)
async def update_patient_profile(
    data: PatientUpdateSchema,
    current_patient: Patient = Depends(get_current_patient),
    db: AsyncSession = Depends(get_db),
):
    updated_patient = await PatientService.update_patient(
        db=db,
        patient=current_patient,
        full_name=data.fullName,
        mobile_number=data.mobileNumber,
        email=data.email,
        address=data.address,
        blood_group=data.bloodGroup,
        allergies=data.allergies,
        medical_conditions=data.medicalConditions,
        emergency_contact_name=data.emergencyContactName,
        emergency_contact_relationship=data.emergencyContactRelationship,
        emergency_contact_mobile=data.emergencyContactMobile,
    )

    return PatientProfileSchema(
        id=str(updated_patient.id),
        fullName=updated_patient.full_name,
        mobileNumber=updated_patient.mobile_number,
        email=updated_patient.email,
        address=updated_patient.address,
        bloodGroup=updated_patient.blood_group,
        allergies=updated_patient.allergies,
        medicalConditions=updated_patient.medical_conditions,
        emergencyContactName=updated_patient.emergency_contact_name,
        emergencyContactRelationship=updated_patient.emergency_contact_relationship,
        emergencyContactMobile=updated_patient.emergency_contact_mobile,
        createdAt=updated_patient.created_at.isoformat(),
    )


@router.get("/me/contacts", response_model=List[EmergencyContactSchema])
async def list_emergency_contacts(
    current_patient: Patient = Depends(get_current_patient),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(PatientEmergencyContact)
        .where(PatientEmergencyContact.patient_id == current_patient.id)
        .order_by(PatientEmergencyContact.created_at.asc())
    )
    rows = (await db.execute(stmt)).scalars().all()
    return [
        EmergencyContactSchema(
            id=str(c.id),
            name=c.name,
            relationship=c.relationship,
            mobileNumber=c.mobile_number,
            notifyOnSos=c.notify_on_sos,
            createdAt=c.created_at.isoformat(),
        )
        for c in rows
    ]


@router.post("/me/contacts", response_model=EmergencyContactSchema, status_code=status.HTTP_201_CREATED)
async def add_emergency_contact(
    data: EmergencyContactCreateSchema,
    current_patient: Patient = Depends(get_current_patient),
    db: AsyncSession = Depends(get_db),
):
    contact = PatientEmergencyContact(
        patient_id=current_patient.id,
        name=data.name.strip(),
        relationship=data.relationship.strip() if data.relationship else None,
        mobile_number=data.mobileNumber.strip(),
        notify_on_sos=data.notifyOnSos,
    )
    db.add(contact)
    await db.commit()
    await db.refresh(contact)
    return EmergencyContactSchema(
        id=str(contact.id),
        name=contact.name,
        relationship=contact.relationship,
        mobileNumber=contact.mobile_number,
        notifyOnSos=contact.notify_on_sos,
        createdAt=contact.created_at.isoformat(),
    )


@router.delete("/me/contacts/{contact_id}", status_code=status.HTTP_200_OK)
async def delete_emergency_contact(
    contact_id: str,
    current_patient: Patient = Depends(get_current_patient),
    db: AsyncSession = Depends(get_db),
):
    try:
        contact_uuid = uuid.UUID(contact_id)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid contact ID.")

    stmt = select(PatientEmergencyContact).where(
        PatientEmergencyContact.id == contact_uuid,
        PatientEmergencyContact.patient_id == current_patient.id,
    )
    contact = (await db.execute(stmt)).scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Emergency contact not found.")

    await db.delete(contact)
    await db.commit()
    return {"success": True, "deletedId": contact_id}


@router.get("/me/emergencies")
async def get_patient_emergency_history(
    current_patient: Patient = Depends(get_current_patient),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Emergency)
        .where(Emergency.patient_id == str(current_patient.id))
        .order_by(desc(Emergency.created_at))
        .limit(50)
    )
    rows = (await db.execute(stmt)).scalars().all()
    return {
        "success": True,
        "emergencies": [
            {
                "id": str(em.id),
                "status": em.status,
                "priority": em.priority,
                "emergencyType": em.emergency_type,
                "latitude": em.latitude,
                "longitude": em.longitude,
                "pickupAddress": em.pickup_address,
                "assignedDriverId": em.assigned_driver_id,
                "createdAt": em.created_at.isoformat() if em.created_at else None,
                "completedAt": em.completed_at.isoformat() if em.completed_at else None,
            }
            for em in rows
        ],
    }
