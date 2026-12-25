// TapPay 扣款與通知處理（停車繳費）。
//   扣款：繳費頁取得 prime → chargeOrder() → Pay by Prime。
//     不用 3D：回應 status=0 就是授權成功，直接入帳。
//     用 3D：回應 payment_url，車主到銀行頁驗證；結果以 Backend Notify＋Record 查詢入帳（handleNotify／refreshOrder）。
//   一筆訂單只能扣款一次（資料庫鎖定＋bank_transaction_id＝訂單編號，TapPay 也會擋重複）。
//   結果不明（逾時、銀行系統錯誤、重複交易）一律不判定失敗，改成「確認中」，由查詢補齊，避免車主重複付款。
import { pool, tx } from "../../db";
import { displayPlate } from "../../edge/service";
import { applyOutcome, PayError } from "../parking";
import { friendlyError, loadTappayConfig, loadWalletConfig, maskTappayRaw, merchantFor, METHOD_LABEL, payByPrime, REDIRECT_METHODS, type TappayMethod } from "./client";
import { tappayProvider } from "./provider";

/** 這些狀態碼代表「不確定有沒有扣到款」，不可判定失敗 */
const UNCERTAIN = new Set([-1, 421, 422, 915, 6001, 10004, 10005, 10006]);

export type ChargeResult =
  | { next: "result"; orderNo: string }                    // 已有結果（成功或確認中），到付款結果頁
  | { next: "redirect"; orderNo: string; url: string };    // 3D 驗證：導到銀行頁

const CARDHOLDER_EMAIL = "service@parkdodo.tw";

export async function chargeOrder(a: { orderNo: string; prime: string; origin: string; method?: TappayMethod }): Promise<ChargeResult> {
  const method: TappayMethod = a.method ?? "card";
  if (!/^PD[A-Z0-9]{8,23}$/.test(a.orderNo)) throw new PayError("訂單不存在，請重新查詢。", 404, "order_not_found");
  if (!a.prime || a.prime.length > 200) throw new PayError("卡片資料不完整，請重新輸入。", 422, "invalid_prime");
  const wallets = loadWalletConfig(process.env);
  if ((method === "applepay" && !wallets.applePay) || (method === "googlepay" && !wallets.googlePay)
    || (method === "linepay" && !wallets.linePay) || (method === "jkopay" && !wallets.jkoPay)) {
    throw new PayError(`${METHOD_LABEL[method]} 尚未開通，請改用信用卡。`, 422, "method_not_enabled");
  }

  // 1. 鎖定訂單並登記「扣款中」：同一筆訂單只會送出一次
  const o = await tx(async (c) => {
    const r = (await c.query(
      `SELECT o.id, o.order_no, o.amount, o.status, o.expires_at, o.plate_no, s.code, s.name, pa.provider
         FROM payment_orders o JOIN sites s ON s.id = o.site_id LEFT JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
        WHERE o.order_no = $1 FOR UPDATE OF o`, [a.orderNo])).rows[0];
    if (!r) throw new PayError("訂單不存在，請重新查詢。", 404, "order_not_found");
    if (r.provider !== "tappay") throw new PayError("這筆訂單不是 TapPay 付款。", 409, "wrong_provider");
    if (r.status === "paid") return { ...r, alreadyPaid: true };
    if (r.status !== "pending" || new Date(r.expires_at) <= new Date()) throw new PayError("付款時間已過，請重新查詢金額。", 409, "order_expired");
    const started = await c.query(
      "SELECT 1 FROM payment_transactions WHERE payment_order_id = $1 AND kind = 'create' AND result_status = 'charging'", [r.id]);
    if (started.rowCount) throw new PayError("這筆付款已送出，正在確認中，請勿重複付款。", 409, "payment_in_progress");
    // 記下付款方式：街口／LINE Pay 沒付完時，車主可以放棄、改用其他方式（abandonWalletAttempt）
    await c.query(
      "INSERT INTO payment_transactions (payment_order_id, kind, amount, result_status, raw_payload) VALUES ($1, 'create', $2, 'charging', $3)",
      [r.id, r.amount, JSON.stringify({ method })]);
    return { ...r, alreadyPaid: false };
  });
  if (o.alreadyPaid) return { next: "result", orderNo: o.order_no };

  const cfg = loadTappayConfig(process.env, o.code);
  if (!cfg) throw new PayError("這個停車場的線上付款還沒開通，請按出口對講機。", 503, "payment_not_configured");

  // 2. 送出扣款
  // 付款方式是瀏覽器說的，不能盡信：有人可能拿一般卡片的 prime 標成 Apple Pay，想跳過 3D 驗證。
  // 所以只有「錢包專用的 TapPay 商家」（TapPay 端只收該錢包，一般卡片會被拒）才不走 3D；
  // 錢包和信用卡共用商家時，照信用卡的 3D 規定，付款方式也先記「信用卡」，之後以 TapPay 查詢結果為準。
  const redirect = REDIRECT_METHODS.has(method);   // LINE Pay／街口：跳到 App 付款，結果以通知＋查詢為準
  const dedicated = method !== "card" && merchantFor(cfg, method) !== cfg.merchantId;
  if (redirect && !dedicated) throw new PayError(`${METHOD_LABEL[method]} 尚未開通，請改用信用卡。`, 422, "method_not_enabled");
  const walletMerchant = dedicated ? merchantFor(cfg, method) : null;
  const amount = Number(o.amount);
  let res;
  try {
    res = await payByPrime(cfg, {
      prime: a.prime, orderNo: o.order_no, amount, merchantId: walletMerchant ?? cfg.merchantId, skip3DS: !!walletMerchant, redirect,
      details: `${o.name} 停車費 ${displayPlate(o.plate_no ?? "")}`,
      cardholder: { phone_number: "", name: displayPlate(o.plate_no ?? "") || "停車車主", email: CARDHOLDER_EMAIL },
      frontendRedirectUrl: `${a.origin}/api/payments/tappay/return?order=${o.order_no}`,
      backendNotifyUrl: `${a.origin}/api/payments/tappay/notify`,
    });
  } catch (e) {
    // 連線逾時等：不知道有沒有扣到，標成確認中，由查詢補齊
    console.error("[tappay charge] 送出失敗", o.order_no, e instanceof Error ? e.message : e);
    await pool().query("UPDATE payment_orders SET status = 'unknown', updated_at = now() WHERE id = $1 AND status = 'pending'", [o.id]);
    return { next: "result", orderNo: o.order_no };
  }
  const raw = { ...maskTappayRaw({ status: res.status, msg: res.msg, rec_trade_id: res.recTradeId, order_number: res.orderNumber, amount: res.amount, acquirer: res.acquirer }) };
  // 記下 TapPay 交易編號：3D 驗證回來後用它查詢結果
  if (res.recTradeId) {
    await pool().query(
      `UPDATE payment_transactions SET provider_txn_id = $2, raw_payload = COALESCE(raw_payload, '{}'::jsonb) || $3::jsonb
        WHERE payment_order_id = $1 AND kind = 'create' AND result_status = 'charging'`, [o.id, res.recTradeId, JSON.stringify(raw)]);
  }

  if (res.status === 0 && res.paymentUrl) {
    // 3D 驗證／LINE Pay／街口：訂單維持 pending，等 Backend Notify／查詢
    return { next: "redirect", orderNo: o.order_no, url: res.paymentUrl };
  }
  if (res.status === 0 && redirect) {
    // 電子支付應該回 payment_url；沒有就不能當成已付款，交給查詢確認
    console.warn("[tappay charge] 電子支付沒有 payment_url，改由查詢確認", o.order_no);
    await pool().query("UPDATE payment_orders SET status = 'unknown', updated_at = now() WHERE id = $1 AND status = 'pending'", [o.id]);
    return { next: "result", orderNo: o.order_no };
  }
  if (res.status === 0) {
    if (res.amount !== null && res.amount !== amount) {
      console.error("[tappay charge] 金額不符", o.order_no, res.amount, amount);
      await pool().query("UPDATE payment_orders SET status = 'unknown', updated_at = now() WHERE id = $1", [o.id]);
      return { next: "result", orderNo: o.order_no };
    }
    await applyOutcome(o.order_no, { kind: "paid", tradeNo: res.recTradeId, amount, paymentType: walletMerchant ? METHOD_LABEL[method] : "信用卡" }, "query", raw);
    return { next: "result", orderNo: o.order_no };
  }
  if (UNCERTAIN.has(res.status)) {
    console.warn("[tappay charge] 結果不明，改由查詢確認", o.order_no, res.status, res.msg);
    await pool().query("UPDATE payment_orders SET status = 'unknown', updated_at = now() WHERE id = $1 AND status = 'pending'", [o.id]);
    return { next: "result", orderNo: o.order_no };
  }
  const reason = friendlyError(res.status, res.msg);
  await applyOutcome(o.order_no, { kind: "failed", reason }, "query", { ...raw, Message: reason });
  throw new PayError(reason, 402, "card_declined");
}

/**
 * Backend Notify（3D 驗證完成後 TapPay 背景通知）。通知沒有簽章，不直接相信內容：
 * 只拿 order_number 找訂單，再用 Record API 查詢，以查詢結果入帳。
 */
export async function handleNotify(body: Record<string, unknown>): Promise<"ok" | "unknown_order"> {
  const orderNo = String(body.order_number ?? body.bank_transaction_id ?? "");
  if (!/^PD[A-Z0-9]{8,23}$/.test(orderNo)) return "unknown_order";
  const o = (await pool().query(
    `SELECT o.amount, s.code, pa.provider FROM payment_orders o JOIN sites s ON s.id = o.site_id
       LEFT JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id WHERE o.order_no = $1`, [orderNo])).rows[0];
  if (!o || o.provider !== "tappay") return "unknown_order";
  const found = await tappayProvider.query(o.code, orderNo, Number(o.amount));
  if (found && (found.outcome.kind === "paid" || found.outcome.kind === "failed")) {
    await applyOutcome(orderNo, found.outcome, "webhook", found.raw);
  }
  return "ok";
}
