import logging
from typing import Any, Dict, List, Optional

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.telemetry import DevicePushToken

logger = logging.getLogger("push_service")

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


class PushClient:
    """HTTP transport abstraction so tests can mock Expo Push delivery cleanly."""

    async def send_messages(self, messages: List[Dict[str, Any]]) -> bool:
        if not messages:
            return True
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                res = await client.post(
                    EXPO_PUSH_URL,
                    json=messages,
                    headers={"Accept": "application/json", "Content-Type": "application/json"},
                )
                return 200 <= res.status_code < 300
        except Exception as exc:
            logger.warning(f"Push delivery failed: {exc}")
            return False


class PushService:
    _client: PushClient = PushClient()

    @classmethod
    def set_client(cls, client: PushClient) -> None:
        cls._client = client

    @classmethod
    async def send_to_user(
        cls,
        db: AsyncSession,
        user_id: str,
        role: str,
        title: str,
        body: str,
        data: Optional[Dict[str, Any]] = None,
        channel_id: str = "emergency_high",
    ) -> int:
        stmt = select(DevicePushToken).where(
            DevicePushToken.user_id == str(user_id),
            DevicePushToken.role == role.upper(),
            DevicePushToken.is_active.is_(True),
        )
        tokens = (await db.execute(stmt)).scalars().all()
        if not tokens:
            return 0

        messages = [
            {
                "to": t.token,
                "title": title,
                "body": body,
                "data": data or {},
                "sound": "default",
                "priority": "high",
                "channelId": channel_id,
            }
            for t in tokens
        ]
        ok = await cls._client.send_messages(messages)
        return len(messages) if ok else 0

    @classmethod
    async def send_to_role(
        cls,
        db: AsyncSession,
        role: str,
        title: str,
        body: str,
        data: Optional[Dict[str, Any]] = None,
        channel_id: str = "emergency_high",
    ) -> int:
        stmt = select(DevicePushToken).where(
            DevicePushToken.role == role.upper(),
            DevicePushToken.is_active.is_(True),
        )
        tokens = (await db.execute(stmt)).scalars().all()
        if not tokens:
            return 0

        messages = [
            {
                "to": t.token,
                "title": title,
                "body": body,
                "data": data or {},
                "sound": "default",
                "priority": "high",
                "channelId": channel_id,
            }
            for t in tokens
        ]
        ok = await cls._client.send_messages(messages)
        return len(messages) if ok else 0
