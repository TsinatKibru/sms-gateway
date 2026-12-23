import test from "node:test";
import assert from "node:assert/strict";
import { generateToken, sha256Hex } from "./crypto";

test("generateToken creates prefixed token and matching SHA-256 hash", () => {
  const tok = generateToken("sms_live");
  assert.ok(tok.raw.startsWith("sms_live_"));
  assert.equal(tok.hash, sha256Hex(tok.raw));
  assert.equal(tok.hash.length, 64);
  assert.ok(tok.raw.startsWith(tok.displayPrefix));
});
