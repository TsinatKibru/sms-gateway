import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, isOidcConfigured } from "@/lib/session";

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  const oidcConfigured = isOidcConfigured();

  if (!session) {
    return NextResponse.json(
      { authenticated: false, oidcConfigured },
      { status: 401 }
    );
  }

  return NextResponse.json({
    authenticated: true,
    email: session.email,
    oidcConfigured,
  });
}
