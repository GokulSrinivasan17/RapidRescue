import time
from collections import defaultdict, deque
from typing import Deque, Dict

from fastapi import HTTPException, Request, status


class SlidingWindowRateLimiter:
    """In-memory per-client sliding-window rate limiter."""

    def __init__(self, max_requests: int, window_seconds: int, scope: str):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.scope = scope
        self._hits: Dict[str, Deque[float]] = defaultdict(deque)

    def _client_key(self, request: Request) -> str:
        forwarded = request.headers.get("x-forwarded-for")
        ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")
        return f"{self.scope}:{ip}"

    async def __call__(self, request: Request) -> None:
        now = time.monotonic()
        key = self._client_key(request)
        bucket = self._hits[key]
        cutoff = now - self.window_seconds

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Rate limit exceeded for {self.scope}. Please retry shortly.",
            )

        bucket.append(now)

    def reset(self) -> None:
        """Clear all recorded hits (useful in unit tests)."""
        self._hits.clear()


auth_rate_limiter = SlidingWindowRateLimiter(max_requests=20, window_seconds=60, scope="auth")
emergency_rate_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60, scope="emergencies")
