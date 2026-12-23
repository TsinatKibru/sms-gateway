import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isOidcConfigured, OAUTH_STATE_COOKIE_NAME } from "@/lib/session";

export async function GET(req: NextRequest) {
  if (!isOidcConfigured()) {
    return NextResponse.json(
      { error: "Google OIDC is not configured on the server." },
      { status: 503 }
    );
  }

  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const redirectUri = `${req.nextUrl.origin}/api/auth/callback`;
  const state = randomBytes(24).toString("base64url");

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");

  const res = NextResponse.redirect(authUrl.toString());
  res.cookies.set(OAUTH_STATE_COOKIE_NAME, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 300,
  });
  return res;
}
