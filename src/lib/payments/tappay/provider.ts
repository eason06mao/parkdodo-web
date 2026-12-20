// TapPay 的付款介面實作：刷卡欄位嵌在我們的繳費頁（TapPay Fields），伺服器用 prime 扣款（/api/pay/tappay/charge）。
import type { PaymentProvider } from "../provider";
import { pool } from "../../db";
import { loadTappayConfig, loadWalletConfig, mapRecords, maskTappayRaw, queryByOrderNo, WEB_SDK_URL } from "./client";

/** 業務要求：付款頁要告知車主是透過 TapPay 付款、本公司不留存卡片資料 */
export const TAPPAY_NOTICE =
  "本公司採用喬睿科技 TapPay 金流交易系統，消費者刷卡時直接在銀行端系統中交易，本公司不會留下您的信用卡資料，以保障您的權益，資料傳輸過程採用嚴密的 SSL 2048bit 加密技術保護。";

export const tappayProvider: PaymentProvider = {
  id: "tappay",
  label: "喬睿科技 TapPay",
  notice: TAPPAY_NOTICE,

  account(siteCode) {
    const cfg = loadTappayConfig(process.env, siteCode);
    if (!cfg) return null;
    const own = process.env[`TAPPAY_MERCHANT_ID_${siteCode.toUpperCase()}`];
    return { env: cfg.env, merchantNo: cfg.merchantId, credentialsRef: own ? `env:TAPPAY_*_${siteCode.toUpperCase()}` : "env:TAPPAY_*" };
  },

  isSandbox: () => process.env.TAPPAY_ENV?.trim() !== "production",

  methodLabels: () => {
    const w = loadWalletConfig(process.env);
    return ["信用卡（VISA、Mastercard、JCB）", ...(w.applePay ? ["Apple Pay"] : []), ...(w.googlePay ? ["Google Pay"] : []),
      ...(w.linePay ? ["LINE Pay"] : []), ...(w.jkoPay ? ["街口支付"] : [])];
  },

  startCheckout(i) {
    const cfg = loadTappayConfig(process.env, i.siteCode);
    if (!cfg) throw new Error(`站點 ${i.siteCode} 沒有 TapPay 設定`);
    return {
      kind: "tappay_card",
      tappay: { appId: Number(cfg.appId), appKey: cfg.appKey, serverType: cfg.env, sdkUrl: WEB_SDK_URL, ...loadWalletConfig(process.env) },
    };
  },

  async query(siteCode, orderNo, amount) {
    const cfg = loadTappayConfig(process.env, siteCode);
    if (!cfg) throw new Error(`站點 ${siteCode} 沒有 TapPay 設定`);
    // 扣款時記下的 TapPay 交易編號（3D 交易用它查最準）
    const t = (await pool().query(
      `SELECT t.provider_txn_id FROM payment_transactions t JOIN payment_orders o ON o.id = t.payment_order_id
        WHERE o.order_no = $1 AND t.kind = 'create' AND t.provider_txn_id IS NOT NULL ORDER BY t.created_at DESC LIMIT 1`, [orderNo])).rows[0];
    const r = await queryByOrderNo(cfg, orderNo, Date.now(), t?.provider_txn_id ?? null);
    if (r.status !== 0) throw new Error(`TapPay 查詢失敗：${r.status} ${r.msg}`);
    const outcome = mapRecords(r.records, { orderNo, amount });
    if (!outcome) return null;
    const rec = r.records.find((x) => x.rec_trade_id === (outcome.kind === "paid" ? outcome.tradeNo : "")) ?? r.records[r.records.length - 1];
    return { outcome, raw: maskTappayRaw(rec) };
  },
};
