import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { handleNotify } from "@/lib/payments/tappay/charge";

// TapPay Backend Notify（3D 驗證交易完成後，POST JSON）。
// 通知沒有簽章：只用 order_number 找訂單，再向 TapPay 查詢（Record API）後入帳。回 2xx 表示收到；失敗 TapPay 會在 1、2、4、8、16 分鐘重送。
export async function POST(req: Request) {
  if (!dbConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const r = await handleNotify(body);
    console.info("[tappay notify]", { order: String(body.order_number ?? ""), result: r });
    // 不認得的訂單也回 200，避免對方一直重送；已記錄在 log
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[tappay notify] failed", String(body.order_number ?? ""), e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "retry" }, { status: 500 });   // 讓 TapPay 稍後重送
  }
}
