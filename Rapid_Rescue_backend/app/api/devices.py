from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.database import get_db
from app.models.telemetry import DevicePushToken
from app.services.routing_service import RoutingService
from app.utils.security import decode_access_token

router = APIRouter(tags=["Devices & Routing"])


class PushTokenRegisterSchema(BaseModel):
    token: str = Field(..., min_length=10, max_length=512)
    platform: str = Field(default="android", max_length=32)


def _extract_caller(request: Request) -> tuple[str, str]:
    auth_header = request.headers.get("authorization")
    if not auth_header or not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication token missing.")
    payload = decode_access_token(auth_header.split(" ", 1)[1])
    role = str(payload.get("role") or "PATIENT").upper()
    user_id = str(payload.get("driver_id") or payload.get("patient_id") or payload.get("admin_id") or payload.get("sub") or "")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject.")
    return user_id, role


@router.post("/api/v1/devices/push-token", status_code=status.HTTP_201_CREATED)
async def register_push_token(
    data: PushTokenRegisterSchema,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id, role = _extract_caller(request)
    clean_token = data.token.strip()

    existing = (
        await db.execute(select(DevicePushToken).where(DevicePushToken.token == clean_token))
    ).scalar_one_or_none()
    if existing:
        existing.user_id = user_id
        existing.role = role
        existing.platform = data.platform
        existing.is_active = True
    else:
        db.add(
            DevicePushToken(
                user_id=user_id,
                role=role,
                token=clean_token,
                platform=data.platform,
                is_active=True,
            )
        )
    await db.commit()
    return {"success": True, "userId": user_id, "role": role}


@router.get("/api/v1/routing/route")
async def get_road_route(
    origin_lat: float = Query(..., ge=-90.0, le=90.0),
    origin_lon: float = Query(..., ge=-180.0, le=180.0),
    dest_lat: float = Query(..., ge=-90.0, le=90.0),
    dest_lon: float = Query(..., ge=-180.0, le=180.0),
):
    route = await RoutingService.get_route(origin_lat, origin_lon, dest_lat, dest_lon)
    return {
        "success": True,
        "provider": route.provider,
        "distanceKm": route.distance_km,
        "durationMinutes": route.duration_minutes,
        "geometry": route.geometry,
    }
