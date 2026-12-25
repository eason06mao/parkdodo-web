// 網站監測用（Google Cloud Monitoring 每分鐘檢查）：網站與資料庫都正常才回 200「ok」。
import { NextResponse } from "next/server";
import { dbConfigured, pool } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (dbConfigured()) await pool().query("SELECT 1");
    return new NextResponse("ok", { headers: { "cache-control": "no-store", "content-type": "text/plain" } });
  } catch (e) {
    console.error("[health]", e instanceof Error ? e.message : e);
    return new NextResponse("db_error", { status: 503, headers: { "cache-control": "no-store" } });
  }
}
