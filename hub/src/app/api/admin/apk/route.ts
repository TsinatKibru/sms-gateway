import { NextRequest, NextResponse } from "next/server";
import { del } from "@vercel/blob";
import { z } from "zod";
import { authenticateAdmin } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/session";
import { getPool } from "@/db/pool";

const recordApkSchema = z.object({
  versionName: z.string().trim().min(1).max(32),
  fileName: z.string().trim().min(1).max(200),
  blobUrl: z.string().url(),
  sizeBytes: z.number().int().positive().max(50 * 1024 * 1024),
});

export async function GET(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const res = await getPool().query(
    `SELECT id, version_name, file_name, blob_url, size_bytes, uploaded_by, created_at
     FROM apk_releases
     ORDER BY created_at DESC
     LIMIT 10`
  );

  return NextResponse.json({
    latestApk: res.rows[0] ?? null,
    releases: res.rows,
  });
}

export async function POST(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof recordApkSchema>;
  try {
    body = recordApkSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const session = getSessionFromRequest(req);
  const pool = getPool();

  const oldRes = await pool.query<{ id: string; blob_url: string }>(
    `SELECT id, blob_url FROM apk_releases WHERE blob_url <> $1`,
    [body.blobUrl]
  );

  const res = await pool.query(
    `INSERT INTO apk_releases (version_name, file_name, blob_url, size_bytes, uploaded_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, version_name, file_name, blob_url, size_bytes, uploaded_by, created_at`,
    [body.versionName, body.fileName, body.blobUrl, body.sizeBytes, session?.email ?? "admin"]
  );

  if (oldRes.rows.length > 0) {
    const oldUrls = oldRes.rows.map((r) => r.blob_url);
    const oldIds = oldRes.rows.map((r) => r.id);
    await del(oldUrls).catch((err) => console.error("Failed to delete old APK blobs:", err));
    await pool.query(`DELETE FROM apk_releases WHERE id = ANY($1::uuid[])`, [oldIds]);
  }

  return NextResponse.json({ release: res.rows[0] }, { status: 201 });
}
