import asyncio
import logging
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app.database.database import engine, AsyncSessionLocal
from app.api import (
    emergency_router,
    auth_router,
    driver_router,
    verification_router,
    admin_router,
    location_router,
    dispatch_router,
    websocket_router,
    ambulance_router,
    patient_router,
    devices_router,
)
from app.services.admin_service import AdminService
from app.utils.logging_config import configure_structured_logging, init_sentry_if_configured
from app.websocket.manager import manager as ws_manager

configure_structured_logging()
init_sentry_if_configured()
logger = logging.getLogger("main")

# Ensure upload directories exist
os.makedirs("uploads/emergencies", exist_ok=True)
os.makedirs("uploads/driver_documents", exist_ok=True)


async def _ws_stale_cleanup_loop() -> None:
    while True:
        await asyncio.sleep(30)
        try:
            removed = await ws_manager.cleanup_stale_connections(max_idle_seconds=90.0)
            if removed:
                logger.info(f"Cleaned up {removed} stale WebSocket connections.")
        except Exception as exc:
            logger.warning(f"WS cleanup error: {exc}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Seed default admin user if database is empty of admins
    async with AsyncSessionLocal() as session:
        try:
            await AdminService.create_default_admin_if_none(session)
        except Exception as e:
            logger.warning(f"Admin seeding notice: {e}")
    cleanup_task = asyncio.create_task(_ws_stale_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()


app = FastAPI(
    title="RapidRescue API",
    description="Emergency Ambulance Backend - Patient, Driver & Admin Modules",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    code = f"HTTP_{exc.status_code}"
    message = exc.detail if isinstance(exc.detail, str) else "Request failed"
    details = None if isinstance(exc.detail, str) else exc.detail
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "code": code,
            "message": message,
            "details": details,
            "detail": exc.detail,
        },
        headers=exc.headers,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "code": "VALIDATION_ERROR",
            "message": "Request validation failed",
            "details": exc.errors(),
            "detail": exc.errors(),
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled server exception")
    return JSONResponse(
        status_code=500,
        content={
            "code": "INTERNAL_SERVER_ERROR",
            "message": "An unexpected internal error occurred.",
            "details": None,
            "detail": "Internal server error",
        },
    )

# Serve uploaded files statically
app.mount("/uploads", StaticFiles(directory="uploads"), name="uploads")

# Register API routers
app.include_router(emergency_router)
app.include_router(auth_router)
app.include_router(driver_router)
app.include_router(verification_router)
app.include_router(admin_router)
app.include_router(location_router)
app.include_router(dispatch_router)
app.include_router(websocket_router)
app.include_router(ambulance_router)
app.include_router(patient_router)
app.include_router(devices_router)



@app.get("/")
async def root():
    return {
        "success": True,
        "message": "RapidRescue Backend is running 🚑",
        "simulatorUrl": "/simulator"
    }


@app.get("/simulator", response_class=HTMLResponse)
async def simulator():
    sim_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static", "simulator.html")
    if not os.path.exists(sim_path):
        sim_path = "static/simulator.html"
    with open(sim_path, "r", encoding="utf-8") as f:
        return HTMLResponse(content=f.read())


@app.get("/health")
async def lightweight_health():
    return {"status": "ok", "service": "rapidrescue-backend"}


@app.get("/health/db")
async def database_health():
    async with engine.connect() as connection:
        await connection.execute(text("SELECT 1"))

    return {
        "success": True,
        "database": "PostgreSQL",
        "message": "Database connected successfully 🗄️"
    }