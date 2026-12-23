import test from "node:test";
import assert from "node:assert/strict";
import { createSessionToken, verifySessionToken } from "./session";

test("createSessionToken and verifySessionToken round-trip for allowlisted email", () => {
  process.env.SESSION_SECRET = "test-session-secret-123456";
  process.env.ADMIN_ALLOWED_EMAILS = "Admin@Example.com, other@example.com";

  const token = createSessionToken("admin@example.com");
  const session = verifySessionToken(token);
  assert.ok(session);
  assert.equal(session.email, "admin@example.com");

  // Tampered token fails
  assert.equal(verifySessionToken(`${token}x`), null);

  // Non-allowlisted email fails
  const deniedToken = createSessionToken("intruder@example.com");
  assert.equal(verifySessionToken(deniedToken), null);
});
