import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateDevice } from "@/lib/auth";
import { reportJobStatus } from "@/lib/queue";

const statusSchema = z.object({
  status: z.enum(["SENT", "DELIVERED", "FAILED"]),
  errorMessage: z.string().max(500).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const device = await authenticateDevice(req);
  if (!device) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof statusSchema>;
  try {
    body = statusSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid job ID" }, { status: 400 });
  }

  const { job, webhookUrl } = await reportJobStatus({
    deviceId: device.id,
    jobId: id,
    status: body.status,
    errorMessage: body.errorMessage,
  });

  if (!job) {
    return NextResponse.json({ error: "Job not found for this device" }, { status: 404 });
  }

  if (webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jobId: job.id,
        status: job.status,
        to: job.to_number,
        priority: job.priority_label,
        sentAt: job.sent_at,
        deliveredAt: job.delivered_at,
        errorMessage: job.error_message,
      }),
    }).catch((err) => console.error("Webhook delivery failed:", err));
  }

  return NextResponse.json({ ok: true, status: job.status });
}
