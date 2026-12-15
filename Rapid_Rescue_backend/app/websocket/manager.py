import json
import logging
import time
from typing import Dict, Set
from fastapi import WebSocket

logger = logging.getLogger("websocket_manager")


class ConnectionManager:
    def __init__(self):
        # Maps driver_id -> WebSocket connection
        self.active_connections: Dict[str, WebSocket] = {}
        # Maps emergency_id or patient_id -> Set[WebSocket]
        self.patient_connections: Dict[str, Set[WebSocket]] = {}
        # Active Admin dashboard WebSockets
        self.admin_connections: Set[WebSocket] = set()
        # Heartbeat last-seen timestamps (epoch seconds)
        self.driver_last_seen: Dict[str, float] = {}
        self.patient_last_seen: Dict[WebSocket, float] = {}
        self.admin_last_seen: Dict[WebSocket, float] = {}

    async def connect(self, driver_id: str, websocket: WebSocket):
        await websocket.accept()
        self.active_connections[driver_id] = websocket
        self.driver_last_seen[driver_id] = time.monotonic()
        logger.info(f"Driver '{driver_id}' connected via WebSocket.")

    def disconnect(self, driver_id: str):
        if driver_id in self.active_connections:
            del self.active_connections[driver_id]
            self.driver_last_seen.pop(driver_id, None)
            logger.info(f"Driver '{driver_id}' disconnected from WebSocket.")

    def touch_driver(self, driver_id: str) -> None:
        if driver_id in self.active_connections:
            self.driver_last_seen[driver_id] = time.monotonic()

    def touch_patient(self, websocket: WebSocket) -> None:
        self.patient_last_seen[websocket] = time.monotonic()

    async def send_pong(self, websocket: WebSocket) -> None:
        await websocket.send_text(
            json.dumps({"type": "PONG", "event": "PONG", "data": {"ts": time.time()}})
        )

    async def cleanup_stale_connections(self, max_idle_seconds: float = 90.0) -> int:
        """Close and remove connections that have exceeded max_idle_seconds without heartbeat."""
        now = time.monotonic()
        removed = 0

        for driver_id, ws in list(self.active_connections.items()):
            last = self.driver_last_seen.get(driver_id, now)
            if now - last > max_idle_seconds:
                try:
                    await ws.close(code=1001)
                except Exception:
                    pass
                self.disconnect(driver_id)
                removed += 1

        for key, ws_set in list(self.patient_connections.items()):
            for ws in list(ws_set):
                last = self.patient_last_seen.get(ws, now)
                if now - last > max_idle_seconds:
                    try:
                        await ws.close(code=1001)
                    except Exception:
                        pass
                    self.disconnect_patient(key, ws)
                    removed += 1

        return removed

    async def send_event_to_driver(self, driver_id: str, event_type: str, data: dict) -> bool:
        """
        Sends a JSON event to a specific driver if connected.
        Includes both 'type' and 'event' keys for client compatibility.
        """
        websocket = self.active_connections.get(driver_id)
        if websocket:
            try:
                payload = {
                    "type": event_type,
                    "event": event_type,
                    "data": data
                }
                await websocket.send_text(json.dumps(payload))
                return True
            except Exception as e:
                logger.error(f"Error sending WS event to driver {driver_id}: {e}")
                self.disconnect(driver_id)
                return False
        return False

    async def connect_patient(self, key: str, websocket: WebSocket):
        await websocket.accept()
        if key not in self.patient_connections:
            self.patient_connections[key] = set()
        self.patient_connections[key].add(websocket)
        self.patient_last_seen[websocket] = time.monotonic()
        logger.info(f"Patient key '{key}' connected via WebSocket.")

    def disconnect_patient(self, key: str, websocket: WebSocket):
        self.patient_last_seen.pop(websocket, None)
        if key in self.patient_connections:
            self.patient_connections[key].discard(websocket)
            if not self.patient_connections[key]:
                del self.patient_connections[key]
            logger.info(f"Patient key '{key}' disconnected from WebSocket.")

    async def send_event_to_patient(self, key: str, event_type: str, data: dict) -> bool:
        """
        Sends a JSON event to all connected Patient WebSockets for an emergency_id or patient_id.
        """
        ws_set = self.patient_connections.get(key)
        if not ws_set:
            return False
        payload = {
            "type": event_type,
            "event": event_type,
            "data": data
        }
        msg = json.dumps(payload)
        to_remove = set()
        sent = False
        for ws in list(ws_set):
            try:
                await ws.send_text(msg)
                sent = True
            except Exception as e:
                logger.error(f"Error sending WS event to patient {key}: {e}")
                to_remove.add(ws)
        for ws in to_remove:
            self.disconnect_patient(key, ws)
        return sent

    async def broadcast_event(self, event_type: str, data: dict):
        payload = {
            "type": event_type,
            "event": event_type,
            "data": data
        }
        message = json.dumps(payload)
        for driver_id, connection in list(self.active_connections.items()):
            try:
                await connection.send_text(message)
            except Exception as e:
                logger.error(f"Error broadcasting WS event to {driver_id}: {e}")
                self.disconnect(driver_id)

    async def connect_admin(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.admin_connections.add(websocket)
        self.admin_last_seen[websocket] = time.monotonic()

    def disconnect_admin(self, websocket: WebSocket) -> None:
        self.admin_connections.discard(websocket)
        self.admin_last_seen.pop(websocket, None)

    def touch_admin(self, websocket: WebSocket) -> None:
        self.admin_last_seen[websocket] = time.monotonic()

    async def send_event_to_admin(self, event_type: str, data: dict) -> int:
        if not self.admin_connections:
            return 0
        msg = json.dumps({"type": event_type, "event": event_type, "data": data})
        sent = 0
        for ws in list(self.admin_connections):
            try:
                await ws.send_text(msg)
                sent += 1
            except Exception:
                self.disconnect_admin(ws)
        return sent


manager = ConnectionManager()
