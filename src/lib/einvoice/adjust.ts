// 退款後的電子發票處理（光貿）：
// - 發票還沒開（待開／失敗）：全額退款 → 標記不開立；部分退款 → 改成用退款後金額開立
// - 已開立、全額退款、而且還在同一期（單月雙月，例如 11–12 月）→ 作廢（/json/f0501）
//   光貿回「已超過修改期限」(3050126) 或「已存在折讓單」(3050141) 時改開折讓
// - 已開立、部分退款或跨期 → 開折讓單（/json/g0401，賣方開立折讓證明通知單）
// 每張發票退款差額 = 訂單已退款金額 − 已作廢/已折讓金額；重跑不會重複處理
import { pool, tx } from "../db";
import { AMEGO_TEST, amegoPost, type AmegoCred } from "./amego";
import { amegoKeys } from "./sites";

const MAX_ADJUST_TRIES = 5;

/** 台北時間的 yyyymmdd */
export function taipeiYmd(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
}
/** 發票期別（兩個月一期）：2026 11–12 月 → "2026-6" */
export function invoicePeriod(d: Date): string {
  const t = new Date(d.getTime() + 8 * 3600_000);
  return `${t.getUTCFullYear()}-${Math.floor(t.getUTCMonth() / 2) + 1}`;
}

/** 含稅金額 → 未稅＋稅額（5%） */
export function splitTax(gross: number) {
  const tax = gross - Math.round(gross / 1.05);
  return { net: gross - tax, tax };
}

/** 折讓單編號（≤16 字，英數）：AL＋台北時間 yymmddHHMMSS＋2 碼 */
export function allowanceNo(now = new Date(), seq = 0): string {
  const t = new Date(now.getTime() + 8 * 3600_000).toISOString().replace(/\D/g, "").slice(2, 14);
  return `AL${t}${String(seq % 100).padStart(2, "0")}`;
}

export function buildG0401(a: { allowanceNumber: string; invoiceNo: string; invoiceDate: string; amount: number;
  buyerTaxId?: string | null; buyerName?: string | null; now?: Date }) {
  const { net, tax } = splitTax(a.amount);
  return [{
    AllowanceNumber: a.allowanceNumber,
    AllowanceDate: taipeiYmd(a.now ?? new Date()),
    AllowanceType: 2,                       // 2：賣方開立折讓證明通知單
    BuyerIdentifier: a.buyerTaxId || "0000000000",
    BuyerName: a.buyerName || (a.buyerTaxId ?? "消費者"),
    ProductItem: [{
      OriginalInvoiceNumber: a.invoiceNo, OriginalInvoiceDate: a.invoiceDate, OriginalDescription: "停車費",
      Quantity: 1, UnitPrice: net, Amount: net, Tax: tax, TaxType: 1,
    }],
    TaxAmount: tax,
    TotalAmount: net,
  }];
}

function credFor(env: string | null, issuerTaxId: string | null): AmegoCred | null {
  if (env === "test") return AMEGO_TEST;
  const k = issuerTaxId ? amegoKeys()[issuerTaxId]?.trim() : "";
  return k ? { taxId: issuerTaxId!, appKey: k } : null;
}

export interface AdjustSummary { voided: number; allowance: number; notIssued: number; reduced: number; failed: number; skipped: number }

/** 處理所有「訂單已退款金額 > 發票已處理金額」的發票 */
export async function adjustRefundedInvoices(fetchImpl: typeof fetch = fetch, now = new Date()): Promise<AdjustSummary> {
  const sum: AdjustSummary = { voided: 0, allowance: 0, notIssued: 0, reduced: 0, failed: 0, skipped: 0 };
  const rows = (await pool().query(
    `SELECT ir.id FROM invoice_records ir JOIN payment_orders o ON o.id = ir.payment_order_id
      WHERE o.refunded_amount > 0 AND ir.adjust_retry < $1
        AND ((ir.status IN ('pending','failed') AND ir.amount > o.amount - o.refunded_amount)
          OR (ir.status IN ('issued','allowance') AND o.refunded_amount > ir.allowance_amount))
      ORDER BY ir.created_at LIMIT 50`, [MAX_ADJUST_TRIES])).rows;
  for (const { id } of rows) {
    await tx(async (c) => {
      const r = (await c.query(
        `SELECT ir.*, o.amount AS order_amount, o.refunded_amount, o.order_no
           FROM invoice_records ir JOIN payment_orders o ON o.id = ir.payment_order_id
          WHERE ir.id = $1 FOR UPDATE OF ir SKIP LOCKED`, [id])).rows[0];
      if (!r) { sum.skipped++; return; }
      const orderAmount = Number(r.order_amount), refunded = Number(r.refunded_amount);
      const audit = (action: string, reason: string, after: object) => c.query(
        `INSERT INTO audit_logs (actor_type, actor_id, org_id, action, target_type, target_id, reason, before_value, after_value)
         VALUES ('system', 'tappay-reconcile', $1, $2, 'invoice_record', $3, $4, $5, $6)`,
        [r.issuer_org_id, action, r.id, reason, JSON.stringify({ status: r.status, amount: Number(r.amount), allowance_amount: Number(r.allowance_amount) }), JSON.stringify(after)]);

      // 1) 還沒開立：直接調整
      if (r.status === "pending" || r.status === "failed") {
        const remain = orderAmount - refunded;
        if (remain <= 0) {
          await c.query("UPDATE invoice_records SET status = 'voided', last_error = '已全額退款，不開立', allowance_amount = $2 WHERE id = $1", [r.id, refunded]);
          await audit("einvoice.refund_not_issue", `訂單 ${r.order_no} 已全額退款`, { status: "voided" });
          sum.notIssued++;
        } else {
          // allowance_amount 記「已處理的退款」，開立後就不會再對同一筆退款開折讓
          await c.query("UPDATE invoice_records SET amount = $2, allowance_amount = $3 WHERE id = $1", [r.id, remain, refunded]);
          await audit("einvoice.refund_reduce", `訂單 ${r.order_no} 部分退款 ${refunded} 元`, { amount: remain });
          sum.reduced++;
        }
        return;
      }

      // 2) 已開立：作廢或折讓
      const delta = refunded - Number(r.allowance_amount);
      if (delta <= 0) { sum.skipped++; return; }
      const cred = credFor(r.vendor_env, r.issuer_tax_id);
      const fail = async (msg: string) => {
        await c.query("UPDATE invoice_records SET adjust_retry = adjust_retry + 1, adjust_error = $2 WHERE id = $1", [r.id, msg.slice(0, 300)]);
        sum.failed++;
      };
      if (!cred) { await fail("沒有該站光貿 App Key，無法作廢／折讓"); return; }
      const issuedAt: Date = r.issued_at ?? r.created_at;
      try {
        const full = refunded >= orderAmount && Number(r.allowance_amount) === 0;
        if (full && invoicePeriod(issuedAt) === invoicePeriod(now)) {
          const v = await amegoPost(cred, "/json/f0501", [{ CancelInvoiceNumber: r.invoice_no, CancelReason: "全額退款" }], fetchImpl);
          if (v.code === 0) {
            await c.query("UPDATE invoice_records SET status = 'voided', voided_at = now(), allowance_amount = $2, adjust_error = NULL WHERE id = $1", [r.id, refunded]);
            await audit("einvoice.void", `訂單 ${r.order_no} 全額退款，作廢發票 ${r.invoice_no}`, { status: "voided" });
            sum.voided++;
            return;
          }
          if (v.code !== 3050126 && v.code !== 3050141) { await fail(`作廢失敗 光貿 ${v.code}：${v.msg}`); return; }
          // 超過修改期限／已有折讓 → 改開折讓
        }
        const no = allowanceNo(now, Number(r.adjust_retry) + (r.allowance_numbers?.length ?? 0));
        const g = await amegoPost(cred, "/json/g0401", buildG0401({
          allowanceNumber: no, invoiceNo: r.invoice_no, invoiceDate: taipeiYmd(issuedAt), amount: delta,
          buyerTaxId: r.buyer_tax_id, buyerName: r.buyer_name, now }), fetchImpl);
        if (g.code !== 0) { await fail(`折讓失敗 光貿 ${g.code}：${g.msg}`); return; }
        await c.query(
          `UPDATE invoice_records SET status = 'allowance', allowance_amount = allowance_amount + $2,
             allowance_numbers = array_append(allowance_numbers, $3), adjust_error = NULL WHERE id = $1`, [r.id, delta, no]);
        await audit("einvoice.allowance", `訂單 ${r.order_no} 退款 ${delta} 元，折讓單 ${no}`, { allowance: delta, allowance_number: no });
        sum.allowance++;
      } catch (e) {
        await fail(`連線失敗：${(e as Error).message}`);
      }
    });
  }
  return sum;
}
