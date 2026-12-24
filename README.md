# SMS Gateway

Self-hosted, clean-room Android SMS gateway built for **Vercel + Neon Postgres + Firebase Cloud Messaging (FCM)** with a **native Kotlin** Android client—no Redis or persistent WebSocket server required.

---

## Architecture

```text
Project Backend ──(HTTPS + API Key)──▶ Vercel Hub (Next.js) ──▶ Neon Postgres
                                              │
                                    (High-priority FCM data push)
                                              ▼
Android Device ◀──(HTTPS claim / status)── GatewayFirebaseService / PollWorker
     │
     ▼ (SmsManager + SubscriptionManager)
  SIM Card ──▶ Recipient
```

### Core Components

| Component | Stack | Responsibilities |
| :--- | :--- | :--- |
| **Hub (`hub/`)** | Next.js App Router, TypeScript, `pg`, `firebase-admin`, `@vercel/blob` | Project API, atomic Postgres queue, FCM push wakeups, Google OIDC + PKCE admin console, APK distribution |
| **Android (`android/`)** | Native Kotlin, Material 3, OkHttp, `WorkManager`, Firebase Messaging, Google Code Scanner | Direct FCM wakeup handling, dual-SIM selection, `SENT`/`DELIVERED` reporting, QR device pairing, pause/resume toggle |

---

## Key Features

- **Per-project API keys & quotas:** SHA-256 hashed (`sms_live_...`), daily message quotas, `idempotencyKey` deduplication, and optional `https://` delivery webhooks.
- **Atomic Postgres queue (no Redis):** `FOR UPDATE SKIP LOCKED` job claiming, `OTP` priority (`100`, 5-minute default expiry) ahead of `BATCH` (`10`), sliding-window throttling (`25 / 30m` with `5` reserved for OTPs), and automatic re-queueing for transient carrier/RIL errors (`extra=21`).
- **Silent FCM wakeups + polling fallback:** `POST /api/messages` sends a data-only high-priority FCM push (`NEW_SMS_JOB`) to wake `GatewayFirebaseService` without showing a notification; `WorkManager` provides a 15-minute polling fallback.
- **Hardened Admin Console:** Google OIDC with PKCE (`S256`), email allowlist (`ADMIN_ALLOWED_EMAILS`), and signed `HttpOnly`, `SameSite=Lax`, `Secure` session cookies.
- **Single-use QR device pairing:** Generates 5-minute, 256-bit `pair_...` codes in the browser, redeemed atomically at `/api/device/pair` via Google Code Scanner (no `CAMERA` permission required).
- **APK release management:** Direct-to-Vercel-Blob upload and one-click download from the **Devices** tab, automatically pruning older APK blobs.

---

## API Reference

### Project Endpoints (`Authorization: Bearer <PROJECT_API_KEY>`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/messages` | Enqueue an `OTP` or `BATCH` SMS job |
| `GET` | `/api/messages` | List the 50 most recent jobs for the project |
| `GET` | `/api/messages/:id` | Fetch status and timestamps for a single job |

### Device Endpoints (`Authorization: Bearer <DEVICE_TOKEN>`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/device/pair` | Exchange a single-use `pair_...` code for a fresh `dev_tok_...` |
| `POST` | `/api/device/register` | Update device FCM token and preferred SIM slot |
| `POST` | `/api/device/jobs/claim` | Atomically claim the next eligible job |
| `POST` | `/api/device/jobs/:id/status` | Report `SENT`, `DELIVERED`, or `FAILED` |

### Admin & Health Endpoints

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Database connectivity check |
| `GET` | `/api/auth/login` | Public | Start Google OIDC + PKCE login flow |
| `GET` | `/api/auth/callback` | Public | Verify OAuth state/PKCE & issue session cookie |
| `POST` | `/api/auth/logout` | Public | Clear session cookie |
| `GET` | `/api/auth/me` | Public | Check current admin session status |
| `GET` | `/api/admin/overview` | Admin session | Paginated jobs, devices, projects, 7-day counts |
| `POST` | `/api/admin/projects` | Admin session | Create a project and return its one-time API key |
| `POST` | `/api/admin/devices` | Admin session | Create a device and return its one-time token |
| `POST` | `/api/admin/devices/:id/pair-code` | Admin session | Issue a 5-minute single-use pairing QR code |
| `POST` | `/api/admin/test-sms` | Admin session | Enqueue a test SMS from the Dashboard |
| `GET` | `/api/admin/test-sms/:id` | Admin session | Poll status for a test SMS job |
| `GET` / `POST` | `/api/admin/apk` | Admin session | Fetch latest APK release or record metadata |
| `POST` | `/api/admin/apk/upload` | Admin session | Issue Vercel Blob client upload token (`.apk`) |

---

## Local Quickstart

### 1. Start Postgres & Migrate the Hub

```bash
docker compose up -d
cd hub
cp .env.example .env
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

### 2. Send a Test OTP

```bash
curl -X POST http://localhost:3000/api/messages \
  -H "Authorization: Bearer <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"to":"+15551234567","body":"Your code is 482910","priority":"OTP"}'
```

### 3. Build the Android App

Open `android/` in Android Studio (or build with Gradle 8.9):

```bash
cd android
gradle assembleDebug
```

---

## Production Deployment (Vercel + Neon + Firebase + Blob)

1. **Vercel & Postgres:** Link `hub/` with `npx vercel link` and attach Neon Postgres (`npx vercel integration add neon`).
2. **Vercel Blob:** Create a Blob store (`npx vercel blob create-store sms-gateway-apk --access public`) for APK distribution.
3. **Environment Variables (Production):**
   - `DATABASE_URL` (auto-set by Neon)
   - `BLOB_READ_WRITE_TOKEN` (auto-set by Vercel Blob)
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_ALLOWED_EMAILS`, `SESSION_SECRET`
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (single-line service account JSON for FCM)
4. **Database Migration:** Run `npx tsx --env-file=.env.local src/db/migrate.ts` against your production database.
5. **Android FCM:** Place `google-services.json` in `android/app/` (Gradle applies `com.google.gms.google-services` automatically when present) and build `assembleRelease`.

---

## Verification

```bash
cd hub
npm run typecheck
npm run build
npm test
```

---

## Further Documentation

- [DESIGN.md](./DESIGN.md) — System flow and UI design tokens
- [AGENTS.md](./AGENTS.md) — Architecture invariants and contributor guidelines
