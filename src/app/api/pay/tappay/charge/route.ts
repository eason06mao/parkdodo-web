import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { origin } from "@/lib/memberOAuth";
import { PayError } from "@/lib/payments/parking";
import { allow, clientIp } from "@/lib/payments/rateLimit";
import { chargeOrder } from "@/lib/payments/tappay/charge";

// POST { orderNo, prime, method? }：繳費頁用 TapPay 刷卡欄位／Apple Pay／Google Pay／LINE Pay／街口取得 prime 後送來扣款（method 預設 card）。
// 回傳 { next: "result" } → 到付款結果頁；{ next: "redirect", url } → 3D 驗證導到銀行頁，或 LINE Pay／街口導到 App 付款。
export async function POST(req: Request) {
  if (!dbConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  if (!allow(`tappay-charge:${clientIp(req)}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: "too_many", message: "嘗試次數太多，請稍後再試，或按出口對講機。" }, { status: 429 });
  }
  const b = (await req.json().catch(() => null)) as { orderNo?: string; prime?: string; method?: string } | null;
  if (!b?.orderNo || !b.prime) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const method = (["applepay", "googlepay", "linepay", "jkopay"] as const).find((m) => m === b.method) ?? "card";
  try {
    const r = await chargeOrder({ orderNo: b.orderNo, prime: b.prime, origin: origin(req), method });
    return NextResponse.json(r, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof PayError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
    console.error("[tappay charge]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "server_error", message: "付款處理失敗，請稍候查看付款結果，勿重複付款。" }, { status: 500 });
  }
}
