# DESIGN.md — SMS Gateway

## 1. Overview
A clean-room, self-hosted Android SMS gateway designed for **Vercel + Postgres + Firebase Cloud Messaging (FCM)** with zero persistent WebSocket servers or Redis dependencies.

## 2. System Flow
```text
Project Backend ──(HTTPS + API Key)──▶ Vercel Hub (Next.js) ──▶ Neon Postgres
                                              │
                                    (High-priority FCM data push)
                                              ▼
Android Phone ◀──(HTTPS claim / status)── GatewayFirebaseService / PollWorker
     │
     ▼ (SmsManager + SubscriptionManager)
  SIM Card ──▶ Recipient
```

## 3. UI & Visual Design System

### Hub Dashboard (`hub/`)
- **Palette:** Clean slate/neutral light & dark-adaptive surface (`#f8fafc` / `#0b1120` background, `#ffffff` / `#111827` elevated cards, `#0f172a` / `#f8fafc` primary text, `#2563eb` primary accent).
- **Status Pills:**
  - `QUEUED`: neutral slate
  - `CLAIMED`: amber
  - `SENT`: blue
  - `DELIVERED`: emerald green
  - `FAILED` / `EXPIRED`: rose red
- **Layout:**
  - Top bar with service status indicator (`/api/health`), `ADMIN_SECRET` unloyour-real-secret-hereck form, and quick-refresh button.
  - Summary KPI cards (Active Devices, Total Projects, Recent Sent/Delivered, Failed/Expired).
  - Quick actions: Create Project (generates `sms_live_...` once), Register Device (generates `dev_tok_...` once), Send Test SMS.
  - Clean tables for Devices (window quota bar, FCM badge, last seen), Projects, and Recent SMS Jobs.

### Android App (`android/`)
- **Design Language:** Material 3 (`Theme.Material3.DayNight.NoActionBar`) with card-based grouping:
  1. **Header:** App title + live connection/FCM status chip.
  2. **Hub Configuration Card:** `TextInputLayout` (OutlinedBox) for Hub URL and Device Token, SIM Slot selector, and Background Polling switch.
  3. **Action Row:** Primary filled button (**Save & Register**) + Outlined tonal button (**Poll & Send Now**).
  4. **Activity Log Card:** Monospace scrollable console output with clear timestamps/entries.
