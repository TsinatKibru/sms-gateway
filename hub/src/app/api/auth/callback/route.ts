import { NextRequest, NextResponse } from "next/server";
import {
  isAllowedAdminEmail,
  isOidcConfigured,
  OAUTH_PKCE_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
  setSessionCookie,
} from "@/lib/session";

export async function GET(req: NextRequest) {
  if (!isOidcConfigured()) {
    return NextResponse.redirect(`${req.nextUrl.origin}/?authError=oidc_not_configured`);
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const expectedState = req.cookies.get(OAUTH_STATE_COOKIE_NAME)?.value;
  const codeVerifier = req.cookies.get(OAUTH_PKCE_COOKIE_NAME)?.value;

  if (!code || !state || !expectedState || !codeVerifier || state !== expectedState) {
    return NextResponse.redirect(`${req.nextUrl.origin}/?authError=invalid_state`);
  }

  const redirectUri = `${req.nextUrl.origin}/api/auth/callback`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
      client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: codeVerifier,
    }),
  });

  if (!tokenRes.ok) {
    return NextResponse.redirect(`${req.nextUrl.origin}/?authError=token_exchange_failed`);
  }

  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) {
    return NextResponse.redirect(`${req.nextUrl.origin}/?authError=missing_access_token`);
  }

  const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  if (!userRes.ok) {
    return NextResponse.redirect(`${req.nextUrl.origin}/?authError=userinfo_failed`);
  }

  const profile = (await userRes.json()) as { email?: string; email_verified?: boolean };
  if (!profile.email || !profile.email_verified || !isAllowedAdminEmail(profile.email)) {
    return NextResponse.redirect(`${req.nextUrl.origin}/?authError=unauthorized_email`);
  }

  const res = NextResponse.redirect(`${req.nextUrl.origin}/`);
  res.cookies.delete(OAUTH_STATE_COOKIE_NAME);
  res.cookies.delete(OAUTH_PKCE_COOKIE_NAME);
  setSessionCookie(res, profile.email);
  return res;
}
