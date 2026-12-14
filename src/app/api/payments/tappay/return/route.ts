import { NextResponse } from "next/server";
import { origin } from "@/lib/memberOAuth";

// 3D 驗證完成後 TapPay 把車主導回這裡（GET，帶 rec_trade_id、order_number、status 等）。
// 只用來轉到付款結果頁；結果頁會向 TapPay 查詢確認，不以這裡的參數入帳。
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const orderNo = q.get("order") ?? q.get("order_number") ?? "";
  const to = /^PD[A-Z0-9]{8,23}$/.test(orderNo) ? `/pay/result?order=${orderNo}` : "/pay";
  return NextResponse.redirect(`${origin(req)}${to}`, 303);
}
