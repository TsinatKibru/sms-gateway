CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  api_key_prefix TEXT NOT NULL,
  webhook_url TEXT,
  daily_quota INTEGER NOT NULL DEFAULT 1000,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  device_token_hash TEXT NOT NULL UNIQUE,
  device_token_prefix TEXT NOT NULL,
  fcm_token TEXT,
  sim_slot INTEGER,
  max_per_window INTEGER NOT NULL DEFAULT 25,
  otp_reserve INTEGER NOT NULL DEFAULT 5,
  window_seconds INTEGER NOT NULL DEFAULT 1800,
  min_batch_interval_ms INTEGER NOT NULL DEFAULT 5000,
  last_sent_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sms_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  to_number TEXT NOT NULL,
  body TEXT NOT NULL,
  priority SMALLINT NOT NULL DEFAULT 10,
  priority_label TEXT NOT NULL DEFAULT 'BATCH' CHECK (priority_label IN ('OTP', 'BATCH')),
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'CLAIMED', 'SENT', 'DELIVERED', 'FAILED', 'EXPIRED')),
  sim_slot INTEGER,
  expires_at TIMESTAMPTZ,
  claimed_by_device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sms_jobs_project_idempotency
  ON sms_jobs (project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sms_jobs_queue
  ON sms_jobs (priority DESC, created_at ASC)
  WHERE status = 'QUEUED';

CREATE INDEX IF NOT EXISTS idx_sms_jobs_device_window
  ON sms_jobs (claimed_by_device_id, claimed_at DESC)
  WHERE status IN ('CLAIMED', 'SENT', 'DELIVERED');

CREATE INDEX IF NOT EXISTS idx_sms_jobs_project_created
  ON sms_jobs (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS apk_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  blob_url TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  uploaded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS device_pairing_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_pairing_codes_device
  ON device_pairing_codes (device_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pairing_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_address TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pairing_attempts_ip_created
  ON pairing_attempts (ip_address, created_at DESC);
