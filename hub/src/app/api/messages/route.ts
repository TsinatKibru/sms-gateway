import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateProject } from "@/lib/auth";
import { enqueueSmsJob } from "@/lib/queue";
import { sendWakeupPush } from "@/lib/fcm";
import { getPool } from "@/db/pool";

const createMessageSchema = z.object({
  to: z.string().trim().regex(/^\+?[0-9]{5,20}$/, "Invalid phone number"),
  body: z.string().min(1).max(1600),
  priority: z.enum(["OTP", "BATCH"]).default("BATCH"),
  deviceId: z.string().uuid().optional(),
  simSlot: z.number().int().min(0).max(3).optional(),
  expiresInSeconds: z.number().int().min(10).max(86400).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export async function POST(req: NextRequest) {
  const project = await authenticateProject(req);
  if (!project) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let parsedBody: z.infer<typeof createMessageSchema>;
  try {
    const json = await req.json();
    parsedBody = createMessageSchema.parse(json);
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const result = await enqueueSmsJob({
    projectId: project.id,
    dailyQuota: project.daily_quota,
    ...parsedBody,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.message, code: result.code }, { status: 429 });
  }

  let pushResult = { sent: 0, failed: 0, skipped: true };
  if (!result.deduplicated && result.targetFcmTokens.length > 0) {
    try {
      pushResult = await sendWakeupPush(result.targetFcmTokens, {
        jobId: result.job.id,
        priority: result.job.priority_label,
      });
    } catch (err) {
      console.error("FCM wakeup failed (polling fallback will still deliver):", err);
    }
  }

  return NextResponse.json(
    {
      job: {
        id: result.job.id,
        status: result.job.status,
        priority: result.job.priority_label,
        expiresAt: result.job.expires_at,
        createdAt: result.job.created_at,
      },
      deduplicated: result.deduplicated,
      push: pushResult,
    },
    { status: result.deduplicated ? 200 : 202 }
  );
}

export async function GET(req: NextRequest) {
  const project = await authenticateProject(req);
  if (!project) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const res = await getPool().query(
    `SELECT id, to_number, priority_label, status, expires_at, sent_at, delivered_at, error_message, created_at
     FROM sms_jobs
     WHERE project_id = $1
     ORDER BY created_at DESC
     LIMIT 50`,
    [project.id]
  );

  return NextResponse.json({ jobs: res.rows });
}
