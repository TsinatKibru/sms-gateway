import { getPool } from "@/db/pool";

export type SmsPriority = "OTP" | "BATCH";
export type SmsJobStatus =
  | "QUEUED"
  | "CLAIMED"
  | "SENT"
  | "DELIVERED"
  | "FAILED"
  | "EXPIRED";

export interface SmsJobRow {
  id: string;
  project_id: string;
  device_id: string | null;
  to_number: string;
  body: string;
  priority: number;
  priority_label: SmsPriority;
  status: SmsJobStatus;
  sim_slot: number | null;
  expires_at: string | null;
  claimed_by_device_id: string | null;
  claimed_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  error_message: string | null;
  attempts: number;
  max_attempts: number;
  idempotency_key: string | null;
  created_at: string;
}

export interface EnqueueInput {
  projectId: string;
  dailyQuota: number;
  to: string;
  body: string;
  priority: SmsPriority;
  deviceId?: string;
  simSlot?: number;
  expiresInSeconds?: number;
  idempotencyKey?: string;
}

export type EnqueueResult =
  | { ok: true; job: SmsJobRow; deduplicated: boolean; targetFcmTokens: string[] }
  | { ok: false; code: "QUOTA_EXCEEDED"; message: string };

export async function enqueueSmsJob(input: EnqueueInput): Promise<EnqueueResult> {
  const pool = getPool();

  if (input.idempotencyKey) {
    const existing = await pool.query<SmsJobRow>(
      `SELECT * FROM sms_jobs WHERE project_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [input.projectId, input.idempotencyKey]
    );
    if (existing.rows[0]) {
      return {
        ok: true,
        job: existing.rows[0],
        deduplicated: true,
        targetFcmTokens: [],
      };
    }
  }

  const quotaRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM sms_jobs
     WHERE project_id = $1
       AND created_at >= DATE_TRUNC('day', NOW())`,
    [input.projectId]
  );
  const usedToday = Number(quotaRes.rows[0]?.count ?? "0");
  if (usedToday >= input.dailyQuota) {
    return {
      ok: false,
      code: "QUOTA_EXCEEDED",
      message: `Daily quota of ${input.dailyQuota} messages exceeded`,
    };
  }

  const priorityNum = input.priority === "OTP" ? 100 : 10;
  const defaultExpiry = input.priority === "OTP" ? 300 : null;
  const ttlSeconds = input.expiresInSeconds ?? defaultExpiry;

  const insertRes = await pool.query<SmsJobRow>(
    `INSERT INTO sms_jobs (
       project_id, device_id, to_number, body, priority, priority_label,
       sim_slot, expires_at, idempotency_key
     )
     VALUES (
       $1, $2, $3, $4, $5, $6,
       $7,
       CASE WHEN $8::integer IS NOT NULL THEN NOW() + make_interval(secs => $8::integer) ELSE NULL END,
       $9
     )
     RETURNING *`,
    [
      input.projectId,
      input.deviceId ?? null,
      input.to,
      input.body,
      priorityNum,
      input.priority,
      input.simSlot ?? null,
      ttlSeconds,
      input.idempotencyKey ?? null,
    ]
  );

  const job = insertRes.rows[0];

  const tokensRes = await pool.query<{ fcm_token: string }>(
    `SELECT fcm_token
     FROM devices
     WHERE is_active = TRUE
       AND fcm_token IS NOT NULL
       AND ($1::uuid IS NULL OR id = $1)`,
    [input.deviceId ?? null]
  );

  return {
    ok: true,
    job,
    deduplicated: false,
    targetFcmTokens: tokensRes.rows.map((r) => r.fcm_token),
  };
}

export type ClaimResult =
  | { claimed: true; job: SmsJobRow }
  | { claimed: false; throttled: boolean; retryAfterMs: number; reason?: string };

export async function claimNextSmsJob(deviceId: string): Promise<ClaimResult> {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      `UPDATE sms_jobs
       SET status = 'EXPIRED'
       WHERE status = 'QUEUED'
         AND expires_at IS NOT NULL
         AND expires_at <= NOW()`
    );

    await client.query(
      `UPDATE sms_jobs
       SET status = CASE WHEN attempts >= max_attempts THEN 'FAILED' ELSE 'QUEUED' END,
           error_message = CASE WHEN attempts >= max_attempts THEN 'Claim timed out' ELSE error_message END
       WHERE status = 'CLAIMED'
         AND claimed_at < NOW() - INTERVAL '2 minutes'`
    );

    const devRes = await client.query<{
      max_per_window: number;
      otp_reserve: number;
      window_seconds: number;
      min_batch_interval_ms: number;
      last_sent_at: string | null;
    }>(
      `UPDATE devices
       SET last_seen_at = NOW()
       WHERE id = $1 AND is_active = TRUE
       RETURNING max_per_window, otp_reserve, window_seconds, min_batch_interval_ms, last_sent_at`,
      [deviceId]
    );

    const device = devRes.rows[0];
    if (!device) {
      await client.query("COMMIT");
      return { claimed: false, throttled: false, retryAfterMs: 30_000, reason: "DEVICE_INACTIVE" };
    }

    const winRes = await client.query<{ used: string; oldest_claimed_at: string | null }>(
      `SELECT COUNT(*)::text AS used, MIN(claimed_at)::text AS oldest_claimed_at
       FROM sms_jobs
       WHERE claimed_by_device_id = $1
         AND status IN ('CLAIMED', 'SENT', 'DELIVERED')
         AND claimed_at > NOW() - make_interval(secs => $2::integer)`,
      [deviceId, device.window_seconds]
    );

    const usedInWindow = Number(winRes.rows[0]?.used ?? "0");
    if (usedInWindow >= device.max_per_window) {
      await client.query("COMMIT");
      return {
        claimed: false,
        throttled: true,
        retryAfterMs: 60_000,
        reason: "WINDOW_LIMIT_REACHED",
      };
    }

    const batchCap = Math.max(1, device.max_per_window - device.otp_reserve);
    const msSinceLastSend = device.last_sent_at
      ? Date.now() - new Date(device.last_sent_at).getTime()
      : Number.POSITIVE_INFINITY;
    const allowBatch =
      usedInWindow < batchCap && msSinceLastSend >= device.min_batch_interval_ms;

    const claimRes = await client.query<SmsJobRow>(
      `WITH next_job AS (
         SELECT id
         FROM sms_jobs
         WHERE status = 'QUEUED'
           AND (device_id IS NULL OR device_id = $1)
           AND (expires_at IS NULL OR expires_at > NOW())
           AND ($2::boolean OR priority >= 100)
         ORDER BY priority DESC, created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE sms_jobs j
       SET status = 'CLAIMED',
           claimed_by_device_id = $1,
           claimed_at = NOW(),
           attempts = j.attempts + 1
       FROM next_job
       WHERE j.id = next_job.id
       RETURNING j.*`,
      [deviceId, allowBatch]
    );

    const job = claimRes.rows[0];
    if (job) {
      await client.query(`UPDATE devices SET last_sent_at = NOW() WHERE id = $1`, [deviceId]);
      await client.query("COMMIT");
      return { claimed: true, job };
    }

    await client.query("COMMIT");
    const retryAfterMs = !allowBatch
      ? Math.max(1000, device.min_batch_interval_ms - Math.max(0, msSinceLastSend))
      : 15_000;
    return {
      claimed: false,
      throttled: !allowBatch,
      retryAfterMs,
      reason: allowBatch ? "QUEUE_EMPTY" : "BATCH_THROTTLED",
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function reportJobStatus(params: {
  deviceId: string;
  jobId: string;
  status: "SENT" | "DELIVERED" | "FAILED";
  errorMessage?: string;
}): Promise<{ job: SmsJobRow | null; webhookUrl: string | null }> {
  const pool = getPool();
  const isTransientRetry =
    params.status === "FAILED" &&
    Boolean(params.errorMessage?.includes("extra=21"));

  const res = await pool.query<SmsJobRow & { webhook_url: string | null }>(
    `UPDATE sms_jobs j
     SET status = CASE
           WHEN $3 = 'SENT' AND j.status = 'DELIVERED' THEN 'DELIVERED'
           WHEN $5::boolean
                AND j.attempts < j.max_attempts
                AND (j.expires_at IS NULL OR j.expires_at > NOW())
             THEN 'QUEUED'
           ELSE $3
         END,
         sent_at = CASE
           WHEN $3 IN ('SENT', 'DELIVERED') THEN COALESCE(j.sent_at, NOW())
           ELSE j.sent_at
         END,
         delivered_at = CASE WHEN $3 = 'DELIVERED' THEN NOW() ELSE j.delivered_at END,
         error_message = COALESCE($4, j.error_message)
     FROM projects p
     WHERE j.id = $1
       AND j.claimed_by_device_id = $2
       AND p.id = j.project_id
     RETURNING j.*, p.webhook_url`,
    [params.jobId, params.deviceId, params.status, params.errorMessage ?? null, isTransientRetry]
  );

  const row = res.rows[0];
  if (!row) return { job: null, webhookUrl: null };
  const { webhook_url, ...job } = row;
  return { job, webhookUrl: webhook_url };
}
