import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateProject } from "@/lib/auth";
import { getPool } from "@/db/pool";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const project = await authenticateProject(req);
  if (!project) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid job ID" }, { status: 400 });
  }
  const res = await getPool().query(
    `SELECT id, to_number, priority_label, status, sim_slot, expires_at,
            claimed_at, sent_at, delivered_at, error_message, attempts, created_at
     FROM sms_jobs
     WHERE id = $1 AND project_id = $2
     LIMIT 1`,
    [id, project.id]
  );

  if (!res.rows[0]) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ job: res.rows[0] });
}
