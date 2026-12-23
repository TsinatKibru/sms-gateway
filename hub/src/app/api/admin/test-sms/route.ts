import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAdmin } from "@/lib/auth";
import { enqueueSmsJob } from "@/lib/queue";
import { sendWakeupPush } from "@/lib/fcm";
import { getPool } from "@/db/pool";

const testSmsSchema = z.object({
  projectId: z.string().uuid(),
  deviceId: z.string().uuid().optional(),
  to: z.string().trim().regex(/^\+?[0-9]{5,20}$/, "Invalid phone number"),
  body: z.string().min(1).max(1600),
  priority: z.enum(["OTP", "BATCH"]).default("OTP"),
});

export async function POST(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof testSmsSchema>;
  try {
    body = testSmsSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const pool = getPool();
  const projectRes = await pool.query<{ id: string; daily_quota: number }>(
    `SELECT id, daily_quota FROM projects WHERE id = $1 AND is_active = TRUE LIMIT 1`,
    [body.projectId]
  );
  const project = projectRes.rows[0];
  if (!project) return NextResponse.json({ error: "Active project not found" }, { status: 404 });

  if (body.deviceId) {
    const deviceRes = await pool.query(`SELECT id FROM devices WHERE id = $1 AND is_active = TRUE LIMIT 1`, [body.deviceId]);
    if (!deviceRes.rows[0]) return NextResponse.json({ error: "Active device not found" }, { status: 404 });
  }

  const result = await enqueueSmsJob({
    projectId: project.id,
    dailyQuota: project.daily_quota,
    to: body.to,
    body: body.body,
    priority: body.priority,
    deviceId: body.deviceId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.message, code: result.code }, { status: 429 });
  }

  let push = { sent: 0, failed: 0, skipped: true };
  if (!result.deduplicated && result.targetFcmTokens.length > 0) {
    try {
      push = await sendWakeupPush(result.targetFcmTokens, {
        jobId: result.job.id,
        priority: result.job.priority_label,
      });
    } catch (err) {
      console.error("FCM wakeup failed for admin test (polling fallback will still deliver):", err);
    }
  }

  return NextResponse.json({
    job: { id: result.job.id, status: result.job.status, priority: result.job.priority_label },
    push,
  }, { status: result.deduplicated ? 200 : 202 });
}
