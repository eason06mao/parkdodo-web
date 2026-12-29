// 光貿電子發票加值中心 API（https://invoice.amego.tw/api_doc/）。
// 每支 API：POST application/x-www-form-urlencoded，欄位 invoice（賣方統編）、data（JSON 字串）、time（秒）、
// sign = md5(data + time + App Key)。測試與正式用同一個網址，用「測試公司」的統編與 App Key 就是測試。
import { createHash } from "node:crypto";
import type { InvoiceChoice } from "../invoice";

export const AMEGO_API = "https://invoice-api.amego.tw";
/** 光貿文件公開的測試公司（不是機密）；測試後台 https://invoice.amego.tw/ 帳號 test@amego.tw */
export const AMEGO_TEST = { taxId: "12345678", appKey: "sHeq7t8G1wiQvhAuIM27" } as const;

export interface AmegoCred { taxId: string; appKey: string }
export interface AmegoReply { code: number; msg: string; [k: string]: unknown }

export const amegoSign = (data: string, time: number, appKey: string) => createHash("md5").update(data + time + appKey).digest("hex");

export async function amegoPost(cred: AmegoCred, path: string, payload: unknown,
  fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<AmegoReply> {
  const data = JSON.stringify(payload);
  const time = Math.floor(now / 1000);
  const body = new URLSearchParams({ invoice: cred.taxId, data, time: String(time), sign: amegoSign(data, time, cred.appKey) });
  const res = await fetchImpl(AMEGO_API + path, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`光貿 HTTP ${res.status}`);
  const j = (await res.json()) as AmegoReply;
  return { ...j, code: Number(j.code), msg: String(j.msg ?? "") };
}

/** 這種發票只能人工處理（舊版「會員載具」「紙本」選項，光貿沒有對應的自動開立方式） */
export class ManualInvoice extends Error {}

/**
 * 組 F0401（開立發票，自動配號）資料。金額一律含稅整數。
 * - 一般（B2C）：買方 0000000000、稅額 0
 * - 打統編（B2B）：稅額 = 總額 − round(總額 / 1.05)，銷售額 = 總額 − 稅額
 * - 無載具：載具、捐贈都留空（光貿範例「B2C 開立發票＋列印」），證明聯到光貿後台列印
 * - 手機條碼：3J0002；Email：光貿會員載具 amego（載具碼＝Email），並寄通知信；捐贈：NPOBAN
 */
export function buildF0401(a: { orderNo: string; amount: number; plate: string; choice: InvoiceChoice }) {
  const c = a.choice;
  if (c.kind === "member" || c.kind === "paper") throw new ManualInvoice(c.kind === "paper" ? "紙本發票需人工開立" : "舊版會員載具需人工開立");
  const b2b = c.kind === "company";
  const tax = b2b ? a.amount - Math.round(a.amount / 1.05) : 0;
  return {
    OrderId: a.orderNo,
    BuyerIdentifier: b2b ? c.taxId : "0000000000",
    BuyerName: b2b ? (c.title?.trim() || c.taxId) : "消費者",
    BuyerEmailAddress: c.kind === "company" || c.kind === "email" ? c.email : "",
    CarrierType: c.kind === "mobile" ? "3J0002" : c.kind === "email" ? "amego" : "",
    CarrierId1: c.kind === "mobile" ? c.barcode : c.kind === "email" ? c.email : "",
    CarrierId2: c.kind === "mobile" ? c.barcode : c.kind === "email" ? c.email : "",
    NPOBAN: c.kind === "donate" ? c.loveCode : "",
    ProductItem: [{ Description: "停車費", Quantity: 1, UnitPrice: a.amount, Amount: a.amount, Remark: a.plate.slice(0, 40), TaxType: 1 }],
    SalesAmount: a.amount - tax,
    FreeTaxSalesAmount: 0,
    ZeroTaxSalesAmount: 0,
    TaxType: 1,
    TaxRate: "0.05",
    TaxAmount: tax,
    TotalAmount: a.amount,
  };
}
