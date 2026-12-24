import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAdmin } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { getPool } from "@/db/pool";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid device ID" }, { status: 400 });
  }

  const pool = getPool();
  const deviceRes = await pool.query<{ id: string; name: string }>(
    `SELECT id, name FROM devices WHERE id = $1 AND is_active = TRUE LIMIT 1`,
    [id]
  );
  const device = deviceRes.rows[0];
  if (!device) {
    return NextResponse.json({ error: "Active device not found" }, { status: 404 });
  }

  const rawCode = `pair_${randomBytes(32).toString("base64url")}`;
  const codeHash = sha256Hex(rawCode);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE device_pairing_codes
       SET consumed_at = NOW()
       WHERE device_id = $1 AND consumed_at IS NULL`,
      [device.id]
    );
    const insertRes = await client.query<{ expires_at: string }>(
      `INSERT INTO device_pairing_codes (device_id, code_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes')
       RETURNING expires_at`,
      [device.id, codeHash]
    );
    await client.query("COMMIT");

    return NextResponse.json({
      pairingCode: rawCode,
      expiresAt: insertRes.rows[0].expires_at,
      device,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
