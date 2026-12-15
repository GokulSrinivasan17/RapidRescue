import csv
import io
from datetime import datetime, timedelta, timezone
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, status, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.database import get_db
from app.utils.security import get_current_admin
from app.models.admin_user import AdminUser
from app.models.admin_verification_action import AdminVerificationAction
from app.models.ambulance import Ambulance
from app.models.driver import Driver, DutyStatus
from app.models.driver_location import DriverLocation
from app.models.emergency import Emergency, EmergencyStatus
from app.services.admin_service import AdminService
from app.schemas.admin import (
    AdminProfileSchema,
    AdminDashboardSummarySchema,
    AdminRejectVerificationSchema,
    AdminDriverListItemSchema,
    AdminDriverDetailSchema,
)

router = APIRouter(prefix="/api/v1/admin", tags=["Admin"])


@router.get("/me", response_model=AdminProfileSchema)
async def get_admin_profile(
    current_admin: AdminUser = Depends(get_current_admin),
):
    return AdminProfileSchema(
        adminId=current_admin.admin_id,
        fullName=current_admin.full_name,
        email=current_admin.email,
        mobileNumber=current_admin.mobile_number,
        role=current_admin.role or "ADMIN",
        isActive=current_admin.is_active,
    )


@router.get("/dashboard/summary")
async def get_dashboard_summary(
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    summary = await AdminService.get_dashboard_summary(db)
    return {
        "success": True,
        **summary,
    }


@router.get("/drivers/verification")
async def get_drivers_verification(
    status: Optional[str] = Query(None, alias="status", description="Filter by status (PENDING, UNDER_REVIEW, VERIFIED, REJECTED, NOT_SUBMITTED)"),
    verificationStatus: Optional[str] = Query(None, alias="verificationStatus"),
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    effective_status = status or verificationStatus
    drivers = await AdminService.get_drivers_verification_list(db, status_filter=effective_status)
    return {
        "success": True,
        "count": len(drivers),
        "drivers": drivers,
    }


@router.get("/drivers/{driver_id}/verification")
async def get_driver_verification_details(
    driver_id: str,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    details = await AdminService.get_driver_verification_details(db, driver_id)
    return {
        "success": True,
        **details,
    }


@router.get("/drivers/{driver_id}/documents/{document_id}")
async def inspect_driver_document(
    driver_id: str,
    document_id: str,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    local_path, mime_type, filename = await AdminService.get_driver_document_file(
        db=db,
        driver_id=driver_id,
        document_id=document_id,
    )
    return FileResponse(
        path=local_path,
        media_type=mime_type,
        filename=filename,
    )


@router.post("/drivers/{driver_id}/verification/start-review")
async def start_review(
    driver_id: str,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    driver = await AdminService.start_review(db, driver_id, current_admin)
    return {
        "success": True,
        "message": f"Review started for driver '{driver_id}'",
        "driverId": driver.id,
        "verificationStatus": driver.verification_status,
    }


@router.post("/drivers/{driver_id}/verification/approve")
async def approve_verification(
    driver_id: str,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    driver = await AdminService.approve_verification(db, driver_id, current_admin)
    return {
        "success": True,
        "message": f"Driver '{driver_id}' has been approved and verified.",
        "driverId": driver.id,
        "verificationStatus": driver.verification_status,
        "dutyStatus": driver.duty_status,
    }


@router.post("/drivers/{driver_id}/verification/reject")
async def reject_verification(
    driver_id: str,
    data: AdminRejectVerificationSchema,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    driver = await AdminService.reject_verification(
        db=db,
        driver_id=driver_id,
        admin=current_admin,
        rejected_doc_type=data.rejectedDocumentType,
        rejection_reason=data.rejectionReason,
    )
    return {
        "success": True,
        "message": f"Verification rejected for driver '{driver_id}'.",
        "driverId": driver.id,
        "verificationStatus": driver.verification_status,
        "rejectedDocumentType": data.rejectedDocumentType,
        "rejectionReason": data.rejectionReason,
    }


class AdminAmbulanceCreateSchema(BaseModel):
    registrationNumber: str = Field(..., min_length=3, max_length=100)
    ambulanceType: str = Field(default="BLS", max_length=50)
    driverId: Optional[str] = None
    hospitalAffiliation: Optional[str] = None
    availabilityStatus: str = Field(default="AVAILABLE", max_length=50)


class AdminAmbulanceUpdateSchema(BaseModel):
    registrationNumber: Optional[str] = None
    ambulanceType: Optional[str] = None
    driverId: Optional[str] = None
    hospitalAffiliation: Optional[str] = None
    availabilityStatus: Optional[str] = None


@router.get("/live-overview")
async def get_admin_live_overview(
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    active_statuses = [
        EmergencyStatus.SEARCHING.value,
        EmergencyStatus.ACCEPTED.value,
        EmergencyStatus.ASSIGNED.value,
        EmergencyStatus.IN_PROGRESS.value,
        EmergencyStatus.ARRIVED.value,
        EmergencyStatus.PATIENT_PICKED.value,
        EmergencyStatus.UNASSIGNED.value,
    ]
    active_emergencies = (
        await db.execute(
            select(Emergency).where(Emergency.status.in_(active_statuses)).order_by(desc(Emergency.created_at))
        )
    ).scalars().all()

    online_drivers = (
        await db.execute(select(Driver).where(Driver.duty_status == DutyStatus.ONLINE.value))
    ).scalars().all()

    driver_markers = []
    for drv in online_drivers:
        latest_loc = (
            await db.execute(
                select(DriverLocation)
                .where(DriverLocation.driver_id == drv.id)
                .order_by(desc(DriverLocation.recorded_at))
                .limit(1)
            )
        ).scalar_one_or_none()
        if latest_loc:
            driver_markers.append({
                "driverId": drv.id,
                "name": drv.full_name,
                "availability": drv.availability_status,
                "latitude": latest_loc.latitude,
                "longitude": latest_loc.longitude,
                "recordedAt": latest_loc.recorded_at.isoformat(),
            })

    all_emergencies = (await db.execute(select(Emergency))).scalars().all()
    total_count = len(all_emergencies)
    accepted_times = [
        (em.accepted_at - em.created_at).total_seconds() / 60.0
        for em in all_emergencies
        if em.accepted_at and em.created_at
    ]
    completed_or_active = sum(
        1 for em in all_emergencies if em.assigned_driver_id is not None
    )
    cancelled_count = sum(1 for em in all_emergencies if em.status == EmergencyStatus.CANCELLED.value)

    return {
        "success": True,
        "kpis": {
            "avgResponseMinutes": round(sum(accepted_times) / len(accepted_times), 1) if accepted_times else 0.0,
            "dispatchSuccessRate": round((completed_or_active / total_count) * 100.0, 1) if total_count else 0.0,
            "cancellationRate": round((cancelled_count / total_count) * 100.0, 1) if total_count else 0.0,
            "activeEmergenciesCount": len(active_emergencies),
            "onlineDriversCount": len(driver_markers),
        },
        "activeEmergencies": [
            {
                "id": str(em.id),
                "status": em.status,
                "priority": em.priority,
                "latitude": em.latitude,
                "longitude": em.longitude,
                "assignedDriverId": em.assigned_driver_id,
                "createdAt": em.created_at.isoformat() if em.created_at else None,
            }
            for em in active_emergencies
        ],
        "onlineDrivers": driver_markers,
    }


@router.get("/emergencies")
async def list_admin_emergencies(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    priority: Optional[str] = Query(default=None),
    from_date: Optional[str] = Query(default=None),
    to_date: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Emergency)
    if status_filter:
        stmt = stmt.where(Emergency.status == status_filter.strip().upper())
    if priority:
        stmt = stmt.where(Emergency.priority == priority.strip().upper())
    if from_date:
        stmt = stmt.where(Emergency.created_at >= datetime.fromisoformat(from_date))
    if to_date:
        stmt = stmt.where(Emergency.created_at <= datetime.fromisoformat(to_date))

    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    rows = (
        await db.execute(stmt.order_by(desc(Emergency.created_at)).limit(limit).offset(offset))
    ).scalars().all()

    return {
        "success": True,
        "total": total,
        "limit": limit,
        "offset": offset,
        "emergencies": [
            {
                "id": str(em.id),
                "patientId": em.patient_id,
                "status": em.status,
                "priority": em.priority,
                "emergencyType": em.emergency_type,
                "assignedDriverId": em.assigned_driver_id,
                "latitude": em.latitude,
                "longitude": em.longitude,
                "createdAt": em.created_at.isoformat() if em.created_at else None,
                "completedAt": em.completed_at.isoformat() if em.completed_at else None,
            }
            for em in rows
        ],
    }


@router.get("/ambulances")
async def list_admin_ambulances(
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(Ambulance))).scalars().all()
    return {
        "success": True,
        "ambulances": [
            {
                "id": a.id,
                "driverId": a.driver_id,
                "registrationNumber": a.registration_number,
                "ambulanceType": a.ambulance_type,
                "hospitalAffiliation": a.hospital_affiliation,
                "availabilityStatus": a.availability_status,
            }
            for a in rows
        ],
    }


@router.post("/ambulances", status_code=status.HTTP_201_CREATED)
async def create_admin_ambulance(
    data: AdminAmbulanceCreateSchema,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    existing = (
        await db.execute(select(Ambulance).where(Ambulance.registration_number == data.registrationNumber.strip()))
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Registration number already exists.")

    amb = Ambulance(
        registration_number=data.registrationNumber.strip(),
        ambulance_type=data.ambulanceType.strip().upper(),
        driver_id=data.driverId,
        hospital_affiliation=data.hospitalAffiliation,
        availability_status=data.availabilityStatus.strip().upper(),
    )
    db.add(amb)
    await db.commit()
    await db.refresh(amb)
    return {
        "success": True,
        "ambulance": {
            "id": amb.id,
            "driverId": amb.driver_id,
            "registrationNumber": amb.registration_number,
            "ambulanceType": amb.ambulance_type,
            "hospitalAffiliation": amb.hospital_affiliation,
            "availabilityStatus": amb.availability_status,
        },
    }


@router.patch("/ambulances/{ambulance_id}")
async def update_admin_ambulance(
    ambulance_id: str,
    data: AdminAmbulanceUpdateSchema,
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    amb = (await db.execute(select(Ambulance).where(Ambulance.id == ambulance_id))).scalar_one_or_none()
    if not amb:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ambulance not found.")

    if data.registrationNumber is not None:
        amb.registration_number = data.registrationNumber.strip()
    if data.ambulanceType is not None:
        amb.ambulance_type = data.ambulanceType.strip().upper()
    if data.driverId is not None:
        amb.driver_id = data.driverId.strip() or None
    if data.hospitalAffiliation is not None:
        amb.hospital_affiliation = data.hospitalAffiliation.strip() or None
    if data.availabilityStatus is not None:
        amb.availability_status = data.availabilityStatus.strip().upper()

    await db.commit()
    await db.refresh(amb)
    return {
        "success": True,
        "ambulance": {
            "id": amb.id,
            "driverId": amb.driver_id,
            "registrationNumber": amb.registration_number,
            "ambulanceType": amb.ambulance_type,
            "hospitalAffiliation": amb.hospital_affiliation,
            "availabilityStatus": amb.availability_status,
        },
    }


@router.get("/audit-logs")
async def list_admin_audit_logs(
    action: Optional[str] = Query(default=None),
    driver_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(AdminVerificationAction)
    if action:
        stmt = stmt.where(AdminVerificationAction.action == action.strip().upper())
    if driver_id:
        stmt = stmt.where(AdminVerificationAction.driver_id == driver_id.strip())

    rows = (
        await db.execute(stmt.order_by(desc(AdminVerificationAction.created_at)).limit(limit).offset(offset))
    ).scalars().all()
    return {
        "success": True,
        "logs": [
            {
                "id": str(r.id),
                "adminId": str(r.admin_id) if r.admin_id else None,
                "driverId": r.driver_id,
                "action": r.action,
                "previousStatus": r.previous_status,
                "newStatus": r.new_status,
                "reason": r.rejection_reason,
                "rejectedDocumentType": r.rejected_document_type,
                "createdAt": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
    }


@router.get("/reports/export")
async def export_admin_report(
    report_type: str = Query(default="emergencies", alias="type"),
    export_format: str = Query(default="csv", alias="format"),
    from_date: Optional[str] = Query(default=None),
    to_date: Optional[str] = Query(default=None),
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    buf = io.StringIO()
    writer = csv.writer(buf)

    if report_type == "drivers":
        rows = (await db.execute(select(Driver))).scalars().all()
        headers = ["id", "full_name", "mobile_number", "verification_status", "duty_status", "availability_status"]
        data_rows = [
            [d.id, d.full_name, d.mobile_number, d.verification_status, d.duty_status, d.availability_status]
            for d in rows
        ]
    else:
        stmt = select(Emergency)
        if from_date:
            stmt = stmt.where(Emergency.created_at >= datetime.fromisoformat(from_date))
        if to_date:
            stmt = stmt.where(Emergency.created_at <= datetime.fromisoformat(to_date))
        rows = (await db.execute(stmt.order_by(desc(Emergency.created_at)))).scalars().all()
        headers = ["id", "patient_id", "status", "priority", "assigned_driver_id", "latitude", "longitude", "created_at"]
        data_rows = [
            [
                str(e.id),
                e.patient_id,
                e.status,
                e.priority,
                e.assigned_driver_id or "",
                e.latitude,
                e.longitude,
                e.created_at.isoformat() if e.created_at else "",
            ]
            for e in rows
        ]

    if export_format.lower() == "pdf":
        # Printable HTML/PDF-ready report view
        th = "".join(f"<th>{h}</th>" for h in headers)
        trs = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in data_rows)
        html = f"<html><body><h1>RapidRescue {report_type.title()} Report</h1><table border='1'><tr>{th}</tr>{trs}</table></body></html>"
        return HTMLResponse(content=html)

    writer.writerow(headers)
    writer.writerows(data_rows)
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=rapidrescue_{report_type}_report.csv"},
    )


@router.post("/maintenance/cleanup-locations")
async def cleanup_old_driver_locations(
    retention_days: int = Query(default=30, ge=1, le=3650),
    current_admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    cutoff = datetime.now(timezone.utc) - timedelta(days=retention_days)
    res = await db.execute(delete(DriverLocation).where(DriverLocation.recorded_at < cutoff))
    await db.commit()
    return {"success": True, "deletedCount": res.rowcount or 0, "retentionDays": retention_days}
