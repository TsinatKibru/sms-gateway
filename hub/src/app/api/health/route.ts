import { NextResponse } from "next/server";
import { getPool } from "@/db/pool";

export async function GET() {
  try {
    await getPool().query("SELECT 1");
    return NextResponse.json({ ok: true, db: "connected" });
  } catch (err) {
    console.error("Health check DB error:", err);
    return NextResponse.json(
      { ok: false, error: "Database unavailable" },
      { status: 500 }
    );
  }
}
