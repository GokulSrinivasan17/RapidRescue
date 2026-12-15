import logging
import os
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import httpx

from app.services.eta_service import ETAService
from app.utils.distance import haversine_distance_km

logger = logging.getLogger("routing_service")


@dataclass
class RouteResult:
    distance_km: float
    duration_minutes: float
    geometry: List[List[float]]  # [[lat, lon], ...]
    provider: str


class RoutingProvider(ABC):
    @abstractmethod
    async def get_route(
        self,
        origin_lat: float,
        origin_lon: float,
        dest_lat: float,
        dest_lon: float,
    ) -> Optional[RouteResult]:
        raise NotImplementedError


class OSRMProvider(RoutingProvider):
    def __init__(self, base_url: Optional[str] = None, timeout_seconds: float = 3.5):
        self.base_url = (base_url or os.getenv("OSRM_BASE_URL", "https://router.project-osrm.org")).rstrip("/")
        self.timeout_seconds = timeout_seconds

    async def get_route(
        self,
        origin_lat: float,
        origin_lon: float,
        dest_lat: float,
        dest_lon: float,
    ) -> Optional[RouteResult]:
        url = (
            f"{self.base_url}/route/v1/driving/"
            f"{origin_lon:.6f},{origin_lat:.6f};{dest_lon:.6f},{dest_lat:.6f}"
            "?overview=full&geometries=geojson"
        )
        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                res = await client.get(url)
                if res.status_code != 200:
                    return None
                data = res.json()
                routes = data.get("routes") or []
                if not routes:
                    return None
                top = routes[0]
                dist_km = round(float(top.get("distance", 0.0)) / 1000.0, 3)
                duration_min = round(max(1.0, float(top.get("duration", 0.0)) / 60.0), 1)
                coords_lon_lat = (top.get("geometry") or {}).get("coordinates") or []
                # Convert GeoJSON [lon, lat] -> Leaflet [lat, lon]
                geometry = [[float(c[1]), float(c[0])] for c in coords_lon_lat if len(c) >= 2]
                if not geometry:
                    geometry = [[origin_lat, origin_lon], [dest_lat, dest_lon]]
                return RouteResult(
                    distance_km=dist_km,
                    duration_minutes=duration_min,
                    geometry=geometry,
                    provider="OSRM",
                )
        except Exception as exc:
            logger.debug(f"OSRM route lookup failed, using fallback: {exc}")
            return None


class RoutingService:
    _cache: Dict[str, Tuple[float, RouteResult]] = {}
    _ttl_seconds: float = 30.0
    _provider: RoutingProvider = OSRMProvider()

    @classmethod
    def set_provider(cls, provider: RoutingProvider) -> None:
        cls._provider = provider
        cls._cache.clear()

    @classmethod
    def clear_cache(cls) -> None:
        cls._cache.clear()

    @classmethod
    async def get_route(
        cls,
        origin_lat: float,
        origin_lon: float,
        dest_lat: float,
        dest_lon: float,
        avg_speed_kmh: Optional[float] = None,
    ) -> RouteResult:
        cache_key = f"{origin_lat:.4f},{origin_lon:.4f}->{dest_lat:.4f},{dest_lon:.4f}"
        now = time.monotonic()
        cached = cls._cache.get(cache_key)
        if cached and (now - cached[0]) < cls._ttl_seconds:
            return cached[1]

        routed = await cls._provider.get_route(origin_lat, origin_lon, dest_lat, dest_lon)
        if routed:
            cls._cache[cache_key] = (now, routed)
            return routed

        # Fallback: Haversine distance + ETAService ML/heuristic
        dist_km = round(haversine_distance_km(origin_lat, origin_lon, dest_lat, dest_lon), 3)
        eta_min = ETAService.predict_eta_safe(distance_km=dist_km, avg_speed_kmh=avg_speed_kmh)
        if eta_min is None:
            eta_min = round(max(1.0, (dist_km / 35.0) * 60.0), 1)
        fallback = RouteResult(
            distance_km=dist_km,
            duration_minutes=float(eta_min),
            geometry=[[origin_lat, origin_lon], [dest_lat, dest_lon]],
            provider="ML_FALLBACK",
        )
        cls._cache[cache_key] = (now, fallback)
        return fallback
