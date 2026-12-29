import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { checkMobileBarcode } from "@/lib/einvoice/barcodeCheck";
import { isMobileBarcode } from "@/lib/invoice";

// GET /api/pay/barcode?code=/ABC+123 → { status: "ok" | "not_found" | "unknown" | "invalid" }
// 繳費頁輸入手機條碼時即時檢查；unknown＝光貿／財政部暫時查不到，照常讓車主付款。
export async function GET(req: Request) {
  const code = (new URL(req.url).searchParams.get("code") ?? "").trim().toUpperCase();
  if (!isMobileBarcode(code)) return NextResponse.json({ status: "invalid" }, { status: 400 });
  if (!dbConfigured()) return NextResponse.json({ status: "unknown" });
  const status = await checkMobileBarcode(code);
  return NextResponse.json({ status }, { headers: { "cache-control": "no-store" } });
}
