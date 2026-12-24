import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { generateToken, sha256Hex } from "@/lib/crypto";
import { getPool } from "@/db/pool";

const pairSchema = z.object({
  pairingCode: z.string().trim().min(16).max(256),
  fcmToken: z.string().min(1).max(4096).nullable().optional(),
  simSlot: z.number().int().min(0).max(3).nullable().optional(),
});

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }
  return (req.headers.get("x-real-ip") ?? "unknown").slice(0, 64);
}

export async function POST(req: NextRequest) {
  let body: z.infer<typeof pairSchema>;
  try {
    body = pairSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid or expired pairing code" }, { status: 400 });
  }

  const ip = getClientIp(req);
  const pool = getPool();

  const rateRes = await pool.query<{ recent_failures: string }>(
    `SELECT COUNT(*)::text AS recent_failures
     FROM pairing_attempts
     WHERE ip_address = $1
       AND created_at > NOW() - INTERVAL '10 minutes'`,
    [ip]
  );
  if (Number(rateRes.rows[0]?.recent_failures ?? "0") >= 10) {
    return NextResponse.json(
      { error: "Too many failed pairing attempts. Try again later." },
      { status: 429 }
    );
  }

  const codeHash = sha256Hex(body.pairingCode);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const consumeRes = await client.query<{ device_id: string }>(
      `UPDATE device_pairing_codes
       SET consumed_at = NOW()
       WHERE code_hash = $1
         AND consumed_at IS NULL
         AND expires_at > NOW()
       RETURNING device_id`,
      [codeHash]
    );

    const matched = consumeRes.rows[0];
    if (!matched) {
      await client.query(
        `INSERT INTO pairing_attempts (ip_address) VALUES ($1)`,
        [ip]
      );
      await client.query("COMMIT");
      return NextResponse.json(
        { error: "Invalid or expired pairing code" },
        { status: 401 }
      );
    }

    const deviceToken = generateToken("dev_tok");
    const devRes = await client.query<{
      id: string;
      name: string;
      sim_slot: number | null;
    }>(
      `UPDATE devices
       SET device_token_hash = $2,
           device_token_prefix = $3,
           fcm_token = COALESCE($4, fcm_token),
           sim_slot = COALESCE($5, sim_slot),
           last_seen_at = NOW()
       WHERE id = $1 AND is_active = TRUE
       RETURNING id, name, sim_slot`,
      [
        matched.device_id,
        deviceToken.hash,
        deviceToken.displayPrefix,
        body.fcmToken ?? null,
        body.simSlot ?? null,
      ]
    );

    const device = devRes.rows[0];
    if (!device) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "Invalid or expired pairing code" },
        { status: 401 }
      );
    }

    await client.query("COMMIT");
    return NextResponse.json({
      deviceToken: deviceToken.raw,
      device,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
