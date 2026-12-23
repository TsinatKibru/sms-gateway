import { NextRequest, NextResponse } from "next/server";
import { authenticateAdmin } from "@/lib/auth";
import { getPool } from "@/db/pool";

export async function GET(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const pool = getPool();
  await pool.query(
    `UPDATE sms_jobs
     SET status = 'EXPIRED'
     WHERE status = 'QUEUED'
       AND expires_at IS NOT NULL
       AND expires_at <= NOW()`
  );

  const [projectsRes, devicesRes, jobsRes, dailyRes] = await Promise.all([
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
       ORDER BY j.created_at DESC
       LIMIT 50`
    ),
    pool.query(
      `SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS count
       FROM sms_jobs
       WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') - INTERVAL '6 days'
       GROUP BY 1
       ORDER BY 1 ASC`
    ),
  ]);

  return NextResponse.json({
    projects: projectsRes.rows,
    devices: devicesRes.rows,
    jobs: jobsRes.rows,
    dailyCounts: dailyRes.rows,
  });
}
