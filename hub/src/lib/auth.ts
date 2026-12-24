import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { getPool } from "@/db/pool";
import { sha256Hex } from "./crypto";
import { getSessionFromRequest, isOidcConfigured } from "./session";

export interface AuthenticatedProject {
  id: string;
  name: string;
  daily_quota: number;
  webhook_url: string | null;
}

export interface AuthenticatedDevice {
  id: string;
  name: string;
  sim_slot: number | null;
  max_per_window: number;
  otp_reserve: number;
  window_seconds: number;
  min_batch_interval_ms: number;
}

function extractBearer(req: NextRequest): string | null {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function authenticateProject(
  req: NextRequest
): Promise<AuthenticatedProject | null> {
  const rawKey = req.headers.get("x-api-key") ?? extractBearer(req);
  if (!rawKey) return null;

  const hash = sha256Hex(rawKey);
  const res = await getPool().query<AuthenticatedProject>(
    `SELECT id, name, daily_quota, webhook_url
     FROM projects
     WHERE api_key_hash = $1 AND is_active = TRUE
     LIMIT 1`,
    [hash]
  );
  return res.rows[0] ?? null;
}

export async function authenticateDevice(
  req: NextRequest
): Promise<AuthenticatedDevice | null> {
  const rawToken = req.headers.get("x-device-token") ?? extractBearer(req);
  if (!rawToken) return null;

  const hash = sha256Hex(rawToken);
  const res = await getPool().query<AuthenticatedDevice>(
    `SELECT id, name, sim_slot, max_per_window, otp_reserve, window_seconds, min_batch_interval_ms
     FROM devices
     WHERE device_token_hash = $1 AND is_active = TRUE
     LIMIT 1`,
    [hash]
  );
  return res.rows[0] ?? null;
}

export function authenticateAdmin(req: NextRequest): boolean {
  // Primary: HttpOnly signed OIDC session cookie
  if (getSessionFromRequest(req)) {
    return true;
  }

  // Only allow ADMIN_SECRET fallback when OIDC is not configured (local dev)
  if (isOidcConfigured()) {
    return false;
  }

  const expected = process.env.ADMIN_SECRET?.trim();
  if (!expected) return false;
  const provided = (req.headers.get("x-admin-secret") ?? extractBearer(req))?.trim();
  if (!provided) return false;
  const a = Buffer.from(sha256Hex(expected), "hex");
  const b = Buffer.from(sha256Hex(provided), "hex");
  return timingSafeEqual(a, b);
}
