# SMS Gateway

Self-hosted, clean-room Android SMS gateway built for **Vercel + Neon Postgres + Firebase Cloud Messaging (FCM)** with a **native Kotlin** Android app and no Redis dependency.

## Architecture
- **Hub (`/hub`)**: Next.js App Router API & Admin Dashboard.
  - **Dashboard (`/`):** Protected by `ADMIN_SECRET`—view connected devices, window throttling usage, projects, and recent SMS jobs, create API keys/device tokens, and send test SMSs.
  - **Per-project API keys:** SHA-256 hashed (`sms_live_...`) with daily quotas, `idempotencyKey` deduplication, and optional delivery webhooks.
  - **Per-device tokens:** SHA-256 hashed (`dev_tok_...`) with FCM registration tokens and SIM slot preferences.
  - **Atomic Postgres queue:** `FOR UPDATE SKIP LOCKED` job claiming, `OTP` priority (`100`, 5-minute default expiry) ahead of `BATCH` (`10`), sliding-window throttling (`25 / 30m` with `5` reserved for OTPs), and automatic re-queueing for transient carrier/RIL errors (`extra=21`).
- **Android (`/android`)**: Native Kotlin Material 3 app.
  - `GatewayFirebaseService` wakes on silent high-priority FCM data pushes (`NEW_SMS_JOB`) without showing a notification.
  - `PollWorker` (`WorkManager`) provides a 15-minute polling fallback plus a manual **Poll & Send Now** trigger.
  - `SmsSender` + `SmsStatusReceiver` handle dual-SIM selection (`SubscriptionManager`), `SmsManager` `SENT`/`DELIVERED` callbacks, and local `jobId` deduplication.

## API Endpoints
- `GET /api/health` — Database health check
- `POST /api/messages` / `GET /api/messages` — Enqueue or list SMS jobs (Bearer project API key)
- `GET /api/messages/:id` — Check single job status (Bearer project API key)
- `POST /api/device/register` — Update device FCM token & SIM slot (Bearer device token)
- `POST /api/device/jobs/claim` — Atomically claim next eligible job (Bearer device token)
- `POST /api/device/jobs/:id/status` — Report `SENT`, `DELIVERED`, or `FAILED` (Bearer device token)
- `GET /api/admin/overview`, `POST /api/admin/projects`, `POST /api/admin/devices` — Admin endpoints (`x-admin-secret`)

## Quickstart (Local)
1. Start Postgres:
   ```bash
   docker compose up -d
   ```
2. Configure, migrate, and seed the Hub:
   ```bash
   cd hub
   cp .env.example .env
   npm install
   npm run db:migrate
   npm run db:seed   # prints your demo API Key and Device Token
   npm run dev
   ```
3. Send a test OTP via `curl`:
   ```bash
   curl -X POST http://localhost:3000/api/messages \
     -H "Authorization: Bearer <API_KEY>" \
     -H "Content-Type: application/json" \
     -d '{"to":"+15551234567","body":"Your code is 482910","priority":"OTP"}'
   ```

## Production (Vercel + Neon + Firebase)
1. Link `/hub` with `npx vercel link`, attach Neon Postgres (`npx vercel integration add neon`), and set `ADMIN_SECRET` and `FIREBASE_SERVICE_ACCOUNT_JSON`.
2. Migrate and seed the production database (`tsx --env-file=.env.local src/db/migrate.ts` and `seed.ts`).
3. Place `google-services.json` in `android/app/` (Gradle automatically applies `com.google.gms.google-services` when present) and build the APK.

## Further Docs
- [DESIGN.md](./DESIGN.md) — System flow and UI/visual design system
- [AGENTS.md](./AGENTS.md) — Architecture invariants, verification commands, and contributor guidelines
