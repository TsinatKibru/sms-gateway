import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateDevice } from "@/lib/auth";
import { getPool } from "@/db/pool";

const registerSchema = z.object({
  fcmToken: z.string().min(1).max(4096).nullable().optional(),
  simSlot: z.number().int().min(0).max(3).nullable().optional(),
});

export async function POST(req: NextRequest) {
  const device = await authenticateDevice(req);
  if (!device) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof registerSchema>;
  try {
    body = registerSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const res = await getPool().query(
    `UPDATE devices
     SET fcm_token = COALESCE($2, fcm_token),
         sim_slot = COALESCE($3, sim_slot),
         last_seen_at = NOW()
     WHERE id = $1
     RETURNING id, name, sim_slot, max_per_window, window_seconds, min_batch_interval_ms`,
    [device.id, body.fcmToken ?? null, body.simSlot ?? null]
  );

  return NextResponse.json({ device: res.rows[0] });
}
