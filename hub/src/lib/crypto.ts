import { createHash, randomBytes } from "node:crypto";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateToken(prefix: string): {
  raw: string;
  hash: string;
  displayPrefix: string;
} {
  const secret = randomBytes(24).toString("base64url");
  const raw = `${prefix}_${secret}`;
  return {
    raw,
    hash: sha256Hex(raw),
    displayPrefix: raw.slice(0, prefix.length + 7),
  };
}
