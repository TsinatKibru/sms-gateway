import { NextRequest, NextResponse } from "next/server";
import { authenticateDevice } from "@/lib/auth";
import { claimNextSmsJob } from "@/lib/queue";

export async function POST(req: NextRequest) {
  const device = await authenticateDevice(req);
  if (!device) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await claimNextSmsJob(device.id);
  if (!result.claimed) {
    return NextResponse.json(
      {
        job: null,
        throttled: result.throttled,
        retryAfterMs: result.retryAfterMs,
        reason: result.reason,
      },
      { status: 200 }
    );
  }

  return NextResponse.json({
    job: {
      id: result.job.id,
      to: result.job.to_number,
      body: result.job.body,
      priority: result.job.priority_label,
      simSlot: result.job.sim_slot ?? device.sim_slot,
      expiresAt: result.job.expires_at,
    },
    throttled: false,
    retryAfterMs: 0,
  });
}
