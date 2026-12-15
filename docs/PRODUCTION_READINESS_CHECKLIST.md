# RapidRescue — Final Production-Readiness Checklist

## 1. Security
- [x] Patient WS (`/ws/patient`) enforces `emergency.patient_id == caller_patient_id`.
- [x] Driver WS (`/ws/driver`) enforces `DRIVER` role + `assigned_driver_id` when `emergency_id` is passed.
- [x] Admin WS (`/ws/admin`) enforces `ADMIN` role.
- [x] REST `/api/v1/emergencies/{id}` and `/cancel` enforce ownership (`401`/`403`).
- [x] Rate limiting active on `/api/v1/auth/*` and `POST /api/v1/emergencies`.
- [x] `Idempotency-Key` prevents duplicate SOS creation on network retries.
- [ ] Replace `CORSMiddleware(allow_origins=["*"])` with explicit allowed origins before public web release.
- [ ] Rotate `SECRET_KEY` and verify `.env` secrets are stored only in Render/EAS secret stores.

## 2. Hosting & Storage
- [ ] Upgrade Render backend from Free tier to **Starter / Always-On** paid instance (eliminates cold-start delays).
- [ ] Run `alembic upgrade head` on Supabase/Render so migrations `8b9c0d1e2f3a`, `9c0d1e2f3a4b`, and `a1b2c3d4e5f6` are applied.
- [ ] Migrate `/uploads` from Render ephemeral disk to **Supabase Storage** or S3 before public launch.
- [ ] Configure `OSRM_BASE_URL` to a dedicated/self-hosted OSRM instance or swap in Google Directions via `RoutingProvider`.

## 3. Database Backups & Retention
- [ ] Enable automated daily Supabase PostgreSQL backups + Point-in-Time Recovery (PITR).
- [ ] Schedule periodic `POST /api/v1/admin/maintenance/cleanup-locations?retention_days=30` (or pg_cron job) to prune old `driver_locations`.

## 4. Monitoring & Crash Reporting
- [x] Lightweight `GET /health` keep-alive and `GET /health/db` readiness probe implemented.
- [x] Structured JSON logging (`app/utils/logging_config.py`) and `SENTRY_DSN` hook (`init_sentry_if_configured`).
- [x] Mobile global error reporting (`src/utils/errorReporting.ts`) in both apps.
- [ ] Set `SENTRY_DSN` in Render environment variables and install `sentry-sdk[fastapi]` in production.
- [ ] Configure UptimeRobot / BetterStack monitor on `GET /health` with alerting.

## 5. Mobile Releases & Verification
- [x] EAS `preview` (APK) and `production` (`app-bundle` + `autoIncrement: true`) profiles configured in `eas.json`.
- [x] Maestro E2E flows (`maestro/*.yaml`) and 16-step two-device checklist (`scripts/two_device_checklist.py`) added.
- [ ] Add `expo-notifications` + FCM `google-services.json` to native builds for backgrounded/killed push alerts.
- [ ] Execute `python scripts/two_device_checklist.py` on two physical Android devices and archive the report.
