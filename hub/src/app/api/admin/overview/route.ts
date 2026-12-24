import { NextRequest, NextResponse } from "next/server";
import { authenticateAdmin } from "@/lib/auth";
import { getPool } from "@/db/pool";

const ALLOWED_STATUSES = new Set([
  "QUEUED",
  "CLAIMED",
  "SENT",
  "DELIVERED",
  "FAILED",
  "EXPIRED",
]);

export async function GET(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = req.nextUrl.searchParams;
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(5, Number.parseInt(params.get("pageSize") ?? "25", 10) || 25));
  const rawStatus = (params.get("status") ?? "ALL").toUpperCase();
  const statusFilter = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : null;
  const queryFilter = params.get("q")?.trim() || null;
  const offset = (page - 1) * pageSize;

  const pool = getPool();
  await pool.query(
    `UPDATE sms_jobs
     SET status = 'EXPIRED'
     WHERE status = 'QUEUED'
       AND expires_at IS NOT NULL
       AND expires_at <= NOW()`
  );

  const [projectsRes, devicesRes, jobsRes, countRes, summaryRes, dailyRes, apkRes] = await Promise.all([
    pool.query(
      `SELECT id, name, api_key_prefix, daily_quota, is_active, created_at
       FROM projects
       ORDER BY created_at DESC`
    ),
    pool.query(
      `SELECT d.id, d.name, d.device_token_prefix, d.sim_slot, d.max_per_window,
              d.window_seconds, d.last_seen_at, d.last_sent_at, d.is_active,
              (d.fcm_token IS NOT NULL) AS has_fcm,
              (
                SELECT COUNT(*)::int
                FROM sms_jobs j
                WHERE j.claimed_by_device_id = d.id
                  AND j.status IN ('CLAIMED', 'SENT', 'DELIVERED')
                  AND j.claimed_at > NOW() - make_interval(secs => d.window_seconds)
              ) AS used_in_window
       FROM devices d
       ORDER BY d.created_at DESC`
    ),
    pool.query(
      `SELECT j.id, p.name AS project_name, j.to_number, j.priority_label, j.status,
              j.attempts, j.error_message, j.created_at, j.sent_at, j.delivered_at
       FROM sms_jobs j
       JOIN projects p ON p.id = j.project_id
       WHERE ($1::text IS NULL OR j.status = $1)
         AND ($2::text IS NULL OR j.to_number ILIKE '%' || $2 || '%' OR j.id::text ILIKE '%' || $2 || '%' OR p.name ILIKE '%' || $2 || '%')
       ORDER BY j.created_at DESC
       LIMIT $3 OFFSET $4`,
      [statusFilter, queryFilter, pageSize, offset]
    ),
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM sms_jobs j
       JOIN projects p ON p.id = j.project_id
       WHERE ($1::text IS NULL OR j.status = $1)
         AND ($2::text IS NULL OR j.to_number ILIKE '%' || $2 || '%' OR j.id::text ILIKE '%' || $2 || '%' OR p.name ILIKE '%' || $2 || '%')`,
      [statusFilter, queryFilter]
    ),
    pool.query<{ total: number; sent: number; queued: number; failed: number }>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status IN ('SENT', 'DELIVERED'))::int AS sent,
         COUNT(*) FILTER (WHERE status IN ('QUEUED', 'CLAIMED'))::int AS queued,
         COUNT(*) FILTER (WHERE status IN ('FAILED', 'EXPIRED'))::int AS failed
       FROM sms_jobs`
    ),
    pool.query(
      `SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS count
       FROM sms_jobs
       WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') - INTERVAL '6 days'
       GROUP BY 1
       ORDER BY 1 ASC`
    ),
    pool.query(
      `SELECT id, version_name, file_name, blob_url, size_bytes, uploaded_by, created_at
       FROM apk_releases
       ORDER BY created_at DESC
       LIMIT 1`
    ),
  ]);

  const totalJobs = countRes.rows[0]?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalJobs / pageSize));

  return NextResponse.json({
    projects: projectsRes.rows,
    devices: devicesRes.rows,
    jobs: jobsRes.rows,
    pagination: {
      page: Math.min(page, totalPages),
      pageSize,
      totalJobs,
      totalPages,
    },
    jobSummary: summaryRes.rows[0] ?? { total: 0, sent: 0, queued: 0, failed: 0 },
    dailyCounts: dailyRes.rows,
    latestApk: apkRes.rows[0] ?? null,
  });
}
