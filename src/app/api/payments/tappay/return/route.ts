import { NextResponse } from "next/server";
import { dbConfigured, pool } from "@/lib/db";
import { origin } from "@/lib/memberOAuth";

// 3D 驗證完成後 TapPay 把車主導回這裡（GET，帶 rec_trade_id、order_number、status 等）。
// 只用來轉到付款結果頁；不以這裡的參數入帳（結果頁會向 TapPay 查詢確認）。
// 網址上的 rec_trade_id 只記下來當「查詢線索」：查詢結果仍要對得上訂單編號才算數。
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const orderNo = q.get("order") ?? q.get("order_number") ?? "";
  const valid = /^PD[A-Z0-9]{8,23}$/.test(orderNo);
  const rec = q.get("rec_trade_id") ?? "";
  if (valid && /^[A-Za-z0-9]{6,40}$/.test(rec) && dbConfigured()) {
    await pool().query(
      `UPDATE payment_transactions t SET provider_txn_id = $2
         FROM payment_orders o
        WHERE o.id = t.payment_order_id AND o.order_no = $1 AND t.kind = 'create' AND t.provider_txn_id IS NULL`, [orderNo, rec])
      .catch((e) => console.error("[tappay return]", e instanceof Error ? e.message : e));
  }
  const to = valid ? `/pay/result?order=${orderNo}` : "/pay";
  return NextResponse.redirect(`${origin(req)}${to}`, 303);
}
