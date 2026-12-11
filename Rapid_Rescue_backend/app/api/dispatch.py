from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.database import get_db
from app.models.driver import Driver
from app.utils.security import get_current_driver
from app.services.dispatch_service import DispatchService
from app.schemas.dispatch import (
    DispatchRespondSchema,
    DispatchRespondResponse,
    DispatchCompleteSchema,
    DispatchCompleteResponse,
)

router = APIRouter(prefix="/api/v1/dispatch", tags=["Dispatch"])


@router.post("/respond", response_model=DispatchRespondResponse)
async def respond_to_dispatch(
    data: DispatchRespondSchema,
    current_driver: Driver = Depends(get_current_driver),
    db: AsyncSession = Depends(get_db),
):
    resp = await DispatchService.respond_to_dispatch(
        db=db,
        driver=current_driver,
        request_id_str=data.requestId,
        action_str=data.action,
    )

    return DispatchRespondResponse(
        success=True,
        requestId=resp.request_id,
        action=resp.action,
    )


@router.post("/complete", response_model=DispatchCompleteResponse)
async def complete_dispatch(
    data: DispatchCompleteSchema,
    current_driver: Driver = Depends(get_current_driver),
    db: AsyncSession = Depends(get_db),
):
    emergency = await DispatchService.complete_incident(
        db=db,
        driver=current_driver,
        request_id_str=data.requestId,
    )

    return DispatchCompleteResponse(
        success=True,
        requestId=str(emergency.id),
        status=emergency.status,
    )


from sqlalchemy import select
from app.models.emergency import Emergency, EmergencyStatus

@router.get("/active")
async def get_active_dispatch(
    current_driver: Driver = Depends(get_current_driver),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Emergency)
        .where(
            Emergency.assigned_driver_id == current_driver.id,
            Emergency.status.in_([
                EmergencyStatus.ACCEPTED.value,
                EmergencyStatus.ASSIGNED.value,
                EmergencyStatus.IN_PROGRESS.value,
            ]),
        )
        .order_by(Emergency.created_at.desc())
    )
    result = await db.execute(stmt)
    emergency = result.scalars().first()

    if not emergency:
        return {"success": True, "hasActive": False, "emergency": None}

    return {
        "success": True,
        "hasActive": True,
        "emergency": {
            "requestId": str(emergency.id),
            "emergencyId": str(emergency.id),
            "status": emergency.status,
            "priority": emergency.priority,
            "patientName": emergency.patient_name,
            "patientPhone": emergency.patient_phone,
            "pickupAddress": emergency.pickup_address,
            "latitude": emergency.latitude,
            "longitude": emergency.longitude,
            "accuracy": emergency.accuracy,
            "frontPhotoUrl": emergency.front_photo_path,
            "createdAt": emergency.created_at.isoformat() if emergency.created_at else None,
        },
    }

