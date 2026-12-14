// 統一金流 PAYUNi 的付款介面實作（整合式支付頁 UPP＋交易查詢）。串接細節在 ./client.ts。
import type { PaymentProvider } from "../provider";
import { buildUppForm, invoiceEnabled, loadPayuniConfig, mapQueryResult, METHOD_LABELS, parkingMethods, queryRows, queryTrade } from "./client";

/** 存進 payment_transactions.raw_payload 前只留這些欄位（不存卡號等敏感資料） */
const KEEP = ["Status", "Message", "MerID", "MerTradeNo", "TradeNo", "TradeAmt", "TradeStatus", "PaymentType", "PaymentDay", "DataSource"];
export function maskPayuniRaw(d: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(d).filter(([k]) => KEEP.includes(k)));
}

export const payuniProvider: PaymentProvider = {
  id: "payuni",
  label: "統一金流 PAYUNi",

  account(siteCode) {
    const cfg = loadPayuniConfig(process.env, siteCode);
    if (!cfg) return null;
    const own = process.env[`PAYUNI_MER_ID_${siteCode.toUpperCase()}`];
    return { env: cfg.env, merchantNo: cfg.merId, credentialsRef: own ? `env:PAYUNI_*_${siteCode.toUpperCase()}` : "env:PAYUNI_*" };
  },

  isSandbox: () => process.env.PAYUNI_ENV !== "production",

  methodLabels: () => parkingMethods(process.env).map((m) => METHOD_LABELS[m]),

  startCheckout(i) {
    const cfg = loadPayuniConfig(process.env, i.siteCode);
    if (!cfg) throw new Error(`站點 ${i.siteCode} 沒有統一金流設定`);
    const qs = `site=${encodeURIComponent(i.siteCode)}`;
    const form = buildUppForm(cfg, {
      merTradeNo: i.orderNo, amount: i.amount, prodDesc: `${i.siteName} 停車費 ${i.plateDisplay}`,
      returnUrl: `${i.origin}/api/payments/payuni/return?${qs}`, notifyUrl: `${i.origin}/api/payments/payuni/notify?${qs}`,
      backUrl: `${i.origin}/pay?${qs}`, expireSec: i.expireSec, methods: parkingMethods(process.env),
      invoice: invoiceEnabled(process.env, i.siteCode),
    });
    return { kind: "form", form: { action: form.action, fields: form.fields as unknown as Record<string, string> } };
  },

  async query(siteCode, orderNo, amount) {
    const cfg = loadPayuniConfig(process.env, siteCode);
    if (!cfg) throw new Error(`站點 ${siteCode} 沒有統一金流設定`);
    const res = await queryTrade(cfg, orderNo);
    const row = queryRows(res.data)[0];
    if (!row) return null;
    return { outcome: mapQueryResult(row, { merTradeNo: orderNo, amount }), raw: maskPayuniRaw(row as Record<string, unknown>) };
  },
};
