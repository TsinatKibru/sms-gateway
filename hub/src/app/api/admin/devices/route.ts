import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAdmin } from "@/lib/auth";
import { generateToken } from "@/lib/crypto";
import { getPool } from "@/db/pool";

const createDeviceSchema = z.object({
  name: z.string().min(1).max(100),
  simSlot: z.number().int().min(0).max(3).optional(),
  maxPerWindow: z.number().int().min(1).max(500).default(25),
  otpReserve: z.number().int().min(0).max(50).default(5),
  windowSeconds: z.number().int().min(60).max(86400).default(1800),
  minBatchIntervalMs: z.number().int().min(0).max(300_000).default(5000),
});

export async function POST(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof createDeviceSchema>;
  try {
    body = createDeviceSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const token = generateToken("dev_tok");
  const res = await getPool().query(
    `INSERT INTO devices (
       name, device_token_hash, device_token_prefix, sim_slot,
       max_per_window, otp_reserve, window_seconds, min_batch_interval_ms
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, name, device_token_prefix, sim_slot, max_per_window, otp_reserve, window_seconds, min_batch_interval_ms, created_at`,
    [
      body.name,
      token.hash,
      token.displayPrefix,
      body.simSlot ?? null,
      body.maxPerWindow,
      body.otpReserve,
      body.windowSeconds,
      body.minBatchIntervalMs,
    ]
  );

  return NextResponse.json({ device: res.rows[0], deviceToken: token.raw }, { status: 201 });
}
