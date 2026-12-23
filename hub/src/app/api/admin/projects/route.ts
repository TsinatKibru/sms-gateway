import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAdmin } from "@/lib/auth";
import { generateToken } from "@/lib/crypto";
import { getPool } from "@/db/pool";

function isSafePublicHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "::1" ||
      host.endsWith(".local") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const createProjectSchema = z.object({
  name: z.string().min(1).max(100),
  dailyQuota: z.number().int().min(1).max(100_000).default(1000),
  webhookUrl: z
    .string()
    .url()
    .refine(isSafePublicHttpsUrl, "Webhook URL must be a public https:// endpoint")
    .optional(),
});

export async function POST(req: NextRequest) {
  if (!authenticateAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: z.infer<typeof createProjectSchema>;
  try {
    body = createProjectSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Invalid request body", details: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 }
    );
  }

  const token = generateToken("sms_live");
  const res = await getPool().query(
    `INSERT INTO projects (name, api_key_hash, api_key_prefix, daily_quota, webhook_url)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, api_key_prefix, daily_quota, webhook_url, created_at`,
    [body.name, token.hash, token.displayPrefix, body.dailyQuota, body.webhookUrl ?? null]
  );

  return NextResponse.json({ project: res.rows[0], apiKey: token.raw }, { status: 201 });
}
