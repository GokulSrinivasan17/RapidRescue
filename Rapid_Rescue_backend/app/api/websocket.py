import logging
import uuid
from typing import Optional
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status, Query
from sqlalchemy import select

from app.database.database import AsyncSessionLocal
from app.models.driver import Driver
from app.models.emergency import Emergency
from app.utils.security import decode_access_token
from app.websocket.manager import manager as ws_manager

logger = logging.getLogger("websocket")
router = APIRouter(tags=["WebSocket"])


@router.websocket("/ws/driver")
async def driver_websocket_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
    emergency_id: Optional[str] = Query(None),
):
    if not token:
        # Check authorization header if query param token not supplied
        auth_header = websocket.headers.get("authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ")[1]

    if not token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    try:
        payload = decode_access_token(token)
        role = payload.get("role")
        if role and role != "DRIVER":
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
        driver_id = payload.get("driver_id") or payload.get("sub")
        if not driver_id:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
    except Exception as e:
        logger.error(f"WebSocket auth failed: {e}")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    async with AsyncSessionLocal() as db:
        driver_row = (
            await db.execute(select(Driver).where(Driver.id == str(driver_id)))
        ).scalar_one_or_none()
        if not driver_row:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        if emergency_id:
            try:
                em_uuid = uuid.UUID(emergency_id)
            except ValueError:
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                return
            emergency_row = (
                await db.execute(select(Emergency).where(Emergency.id == em_uuid))
            ).scalar_one_or_none()
            if not emergency_row or str(emergency_row.assigned_driver_id) != str(driver_id):
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                return

    await ws_manager.connect(str(driver_id), websocket)
    try:
        while True:
            # Keep connection open and receive optional client messages/pings
            data = await websocket.receive_text()
            ws_manager.touch_driver(str(driver_id))
            if data.strip().upper() == "PING" or '"PING"' in data:
                await ws_manager.send_pong(websocket)
            else:
                logger.info(f"Received WS message from driver {driver_id}")
    except WebSocketDisconnect:
        ws_manager.disconnect(str(driver_id))
    except Exception as e:
        logger.error(f"WebSocket error for driver {driver_id}: {e}")
        ws_manager.disconnect(str(driver_id))


@router.websocket("/ws/patient")
async def patient_websocket_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
    emergency_id: Optional[str] = Query(None),
    patient_id: Optional[str] = Query(None),
):
    if not token:
        auth_header = websocket.headers.get("authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ")[1]

    if not token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    try:
        payload = decode_access_token(token)
        role = payload.get("role")
        if role and role != "PATIENT":
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
        caller_patient_id = str(payload.get("patient_id") or payload.get("sub") or "")
        if not caller_patient_id:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
    except Exception as e:
        logger.warning(f"Patient WebSocket token decoding failed: {e}")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    sub_key = emergency_id or patient_id or caller_patient_id

    if emergency_id:
        try:
            em_uuid = uuid.UUID(emergency_id)
        except ValueError:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        async with AsyncSessionLocal() as db:
            emergency = (
                await db.execute(select(Emergency).where(Emergency.id == em_uuid))
            ).scalar_one_or_none()

        if not emergency or str(emergency.patient_id) != caller_patient_id:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
    elif patient_id and str(patient_id) != caller_patient_id:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    sub_key_str = str(sub_key)
    await ws_manager.connect_patient(sub_key_str, websocket)

    try:
        # Send initial status event on connect
        await ws_manager.send_event_to_patient(
            key=sub_key_str,
            event_type="EMERGENCY_SEARCHING",
            data={
                "emergencyId": sub_key_str,
                "status": "SEARCHING"
            }
        )
        while True:
            data = await websocket.receive_text()
            ws_manager.touch_patient(websocket)
            if data.strip().upper() == "PING" or '"PING"' in data:
                await ws_manager.send_pong(websocket)
            else:
                logger.info(f"Received WS message from patient {sub_key_str}")
    except WebSocketDisconnect:
        ws_manager.disconnect_patient(sub_key_str, websocket)
    except Exception as e:
        logger.error(f"WebSocket error for patient {sub_key_str}: {e}")
        ws_manager.disconnect_patient(sub_key_str, websocket)


@router.websocket("/ws/admin")
async def admin_websocket_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
):
    if not token:
        auth_header = websocket.headers.get("authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1]

    if not token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    try:
        payload = decode_access_token(token)
        if str(payload.get("role") or "").upper() != "ADMIN":
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
    except Exception:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await ws_manager.connect_admin(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            ws_manager.touch_admin(websocket)
            if data.strip().upper() == "PING" or '"PING"' in data:
                await ws_manager.send_pong(websocket)
    except WebSocketDisconnect:
        ws_manager.disconnect_admin(websocket)
    except Exception:
        ws_manager.disconnect_admin(websocket)
