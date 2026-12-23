import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAdmin } from "@/lib/auth";
import { getPool } from "@/db/pool";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid job ID" }, { status: 400 });
  }

  const result = await getPool().query(
    `SELECT id, status, priority_label, attempts, error_message, created_at, claimed_at, sent_at, delivered_at
     FROM sms_jobs WHERE id = $1 LIMIT 1`,
    [id]
  );
  if (!result.rows[0]) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ job: result.rows[0] });
}
