# AGENTS.md — SMS Gateway

Guide for AI coding agents and contributors working in `/home/calm/Documents/Homelab/sms-gateway`.

## Repository Layout
- `hub/` — Next.js App Router (TypeScript) deployed on Vercel, backed by Neon Postgres (`pg`) and Firebase Admin (`firebase-admin`).
  - `src/db/schema.sql` — Postgres schema (`projects`, `devices`, `sms_jobs`).
  - `src/lib/` — Core domain logic: `auth.ts`, `crypto.ts`, `fcm.ts`, `queue.ts`.
  - `src/app/api/` — REST endpoints for projects (`/api/messages`), devices (`/api/device/*`), and admin (`/api/admin/*`).
  - `src/app/page.tsx` — Admin Dashboard UI.
- `android/` — Native Kotlin Android app (`minSdk 26`, `targetSdk 35`, Material 3).
  - `app/src/main/java/com/smsgateway/app/` — `MainActivity`, `GatewayFirebaseService`, `PollWorker`, `JobRunner`, `HubClient`, `SmsSender`, `SmsStatusReceiver`, `Prefs`.

## Architecture & Invariants
1. **No Redis:** All queuing, OTP priority (`priority = 100`), expiry (`expires_at`), and per-device sliding-window throttling live in Postgres using `FOR UPDATE SKIP LOCKED`.
2. **Token Security:** Raw project API keys (`sms_live_...`) and device tokens (`dev_tok_...`) are never stored; only SHA-256 hex hashes are persisted.
3. **FCM + Polling Fallback:** `POST /api/messages` sends a silent data-only high-priority FCM push (`NEW_SMS_JOB`). `WorkManager` periodic polling (`15m`) acts as a fallback.
4. **Idempotency:**
   - Server-side: `(project_id, idempotency_key)` unique index on `sms_jobs`.
   - Device-side: `Prefs.hasSentJob(jobId)` prevents duplicate sends on retries.
5. **Android `PendingIntent` & `SmsManager`:**
   - Always use `PendingIntent.FLAG_MUTABLE` (with an explicit non-exported `SmsStatusReceiver`) on Android 12+ so `SmsManager` can populate `resultCode` and `errorCode` extras.
   - Ignore non-`RESULT_OK` codes on `ACTION_SMS_DELIVERED` (carriers frequently omit delivery PDUs and return `0`).
   - Transient `extra=21` (`RESULT_RIL_SMS_SEND_FAIL_RETRY`) failures auto-requeue when `attempts < max_attempts` and not expired.

## Verification Commands
- **Hub:**
  ```bash
  cd hub
  npm run typecheck
  npm run build
  npm test
  ```
- **Android:**
  ```bash
  cd android
  ./gradlew assembleDebug   # or Gradle 8.9 assembleDebug
  ```

## Secrets & Git Hygiene
- Never commit `.env`, `.env.local`, `google-services.json`, or Firebase service account `.json` files.
- Never run `git commit` unless explicitly instructed by the user.
