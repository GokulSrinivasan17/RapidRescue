from fastapi import APIRouter, Depends, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.database import get_db
from app.models.driver import Driver, VerificationStatus
from app.models.emergency import Emergency, EmergencyStatus
from app.utils.security import get_current_driver
from app.services.driver_service import DriverService
from app.schemas.driver import (
    DriverProfileResponse,
    DutyStatusUpdateSchema,
    DutyStatusResponse,
    AvailabilityUpdateSchema,
    AvailabilityResponse,
)

router = APIRouter(prefix="/api/v1/drivers", tags=["Driver"])


@router.get("/me", response_model=DriverProfileResponse)
async def get_driver_profile(
    current_driver: Driver = Depends(get_current_driver),
):
    is_verified = (current_driver.verification_status == VerificationStatus.VERIFIED.value)
    return DriverProfileResponse(
        id=current_driver.id,
        fullName=current_driver.full_name,
        mobileNumber=current_driver.mobile_number,
        email=current_driver.email,
        dateOfBirth=current_driver.date_of_birth,
        address=current_driver.residential_address,
        emergencyContact=current_driver.emergency_contact,
        yearsOfExperience=current_driver.years_of_experience,
        isVerified=is_verified,
        verificationStatus=current_driver.verification_status,
        dutyStatus=current_driver.duty_status,
        availability=current_driver.availability_status,
    )


@router.patch("/me/duty-status", response_model=DutyStatusResponse)
async def update_duty_status(
    data: DutyStatusUpdateSchema,
    current_driver: Driver = Depends(get_current_driver),
    db: AsyncSession = Depends(get_db),
):
    updated_driver = await DriverService.update_duty_status(
        db=db,
        driver=current_driver,
        new_duty_status=data.status,
    )

    return DutyStatusResponse(
        success=True,
        dutyStatus=updated_driver.duty_status,
        availabilityStatus=updated_driver.availability_status,
        message=f"Duty status updated to {updated_driver.duty_status}",
    )


@router.patch("/me/availability", response_model=AvailabilityResponse)
async def update_availability(
    data: AvailabilityUpdateSchema,
    current_driver: Driver = Depends(get_current_driver),
    db: AsyncSession = Depends(get_db),
):
    updated_driver = await DriverService.update_availability_status(
        db=db,
        driver=current_driver,
        new_availability=data.status,
    )

    return AvailabilityResponse(
        success=True,
        availabilityStatus=updated_driver.availability_status,
        message=f"Availability status updated to {updated_driver.availability_status}",
    )


@router.get("/me/trips")
async def get_driver_trip_history(
    current_driver: Driver = Depends(get_current_driver),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Emergency)
        .where(
            Emergency.assigned_driver_id == current_driver.id,
            Emergency.status.in_([
                EmergencyStatus.COMPLETED.value,
                EmergencyStatus.CANCELLED.value,
            ]),
        )
        .order_by(desc(Emergency.created_at))
        .limit(50)
    )
    rows = (await db.execute(stmt)).scalars().all()
    trips = []
    for em in rows:
        duration_minutes = None
        if em.accepted_at and em.completed_at:
            duration_minutes = max(1, round((em.completed_at - em.accepted_at).total_seconds() / 60.0))
        trips.append({
            "id": str(em.id),
            "status": em.status,
            "emergencyType": em.emergency_type,
            "priority": em.priority,
            "pickupAddress": em.pickup_address,
            "date": (em.completed_at or em.created_at).isoformat() if (em.completed_at or em.created_at) else None,
            "durationMinutes": duration_minutes,
            "distanceKm": None,
        })
    return {"success": True, "trips": trips}
