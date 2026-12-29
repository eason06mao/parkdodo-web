// 付款成功後，向光貿開立電子發票（只處理 TapPay 付款；統一金流由統一金流串光貿開立）。
// - 金流是測試環境（sandbox）的付款 → 一律開在光貿「測試公司」，不會用到真的字軌
// - 金流是正式環境 → 該站要列在 EINVOICE_SITES（光貿已啟用），並用該站統編與 App Key（Secret Manager「amego-keys」）；
//   任一不符就留「待開」，絕不改用別站統編代開
// - 失敗會重試（付款當下一次，之後每分鐘排程），超過 MAX_TRIES 次改為「失敗」，後台人工處理
// - 重試前先用訂單編號向光貿查詢，避免「其實開成功了、只是我們沒收到回覆」而重複開立
import { pool, tx } from "../db";
import type { InvoiceChoice } from "../invoice";
import { AMEGO_TEST, ManualInvoice, amegoPost, buildF0401, type AmegoCred } from "./amego";
import { NO_RETRY_CODES } from "./hints";
import { NOT_ENABLED_MSG, amegoKeys, einvoiceSites } from "./sites";

const MAX_TRIES = 8;
/** 光貿 invoice_query「查無資料」 */
const NOT_FOUND = 71;

/** 只用「該站自己的統編」的金鑰；找不到就不開（絕不改用別站的金鑰代開） */
function credFor(environment: string | null, issuerTaxId: string | null): AmegoCred | null {
  if (process.env.AMEGO?.trim() === "off") return null;
  if (environment !== "production") return AMEGO_TEST;
  const k = issuerTaxId ? amegoKeys()[issuerTaxId]?.trim() : "";
  return k ? { taxId: issuerTaxId!, appKey: k } : null;
}

export interface IssueSummary { issued: number; failed: number; waiting: number }

/** 開立待開立的發票。orderNo：只處理這張訂單（付款當下呼叫） */
export async function issueInvoices(opts: { orderNo?: string; limit?: number } = {}, fetchImpl: typeof fetch = fetch): Promise<IssueSummary> {
  const sum: IssueSummary = { issued: 0, failed: 0, waiting: 0 };
  const rows = (await pool().query(
    `SELECT ir.id, ir.issuer_tax_id, ir.amount, ir.retry_count, o.order_no, o.plate_no, o.invoice_request, pa.environment, s.code AS site_code
       FROM invoice_records ir
       JOIN payment_orders o ON o.id = ir.payment_order_id
       JOIN sites s ON s.id = o.site_id
       JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
      WHERE ir.status = 'pending' AND pa.provider = 'tappay' AND ($1::text IS NULL OR o.order_no = $1)
      ORDER BY ir.created_at LIMIT $2`, [opts.orderNo ?? null, opts.limit ?? 20])).rows;

  const enabled = einvoiceSites();
  for (const r of rows) {
    // 正式環境：站點的光貿還沒啟用 → 留待開，不送、不重試（業主 12/22）
    if (r.environment === "production" && !enabled.has(String(r.site_code).toUpperCase())) {
      sum.waiting++;
      await pool().query("UPDATE invoice_records SET last_error = $2 WHERE id = $1 AND status = 'pending'", [r.id, NOT_ENABLED_MSG]);
      continue;
    }
    const cred = credFor(r.environment, r.issuer_tax_id);
    if (!cred) {
      sum.waiting++;
      await pool().query("UPDATE invoice_records SET last_error = $2 WHERE id = $1 AND status = 'pending'", [r.id, "尚未設定光貿 App Key，暫不開立"]);
      continue;
    }
    await tx(async (c) => {
      // 鎖住這筆，避免付款當下與排程同時開立
      const cur = (await c.query("SELECT status, retry_count FROM invoice_records WHERE id = $1 FOR UPDATE SKIP LOCKED", [r.id])).rows[0];
      if (!cur || cur.status !== "pending") return;
      const env = cred.taxId === AMEGO_TEST.taxId ? "test" : "production";
      const done = async (no: string, time: number | null, random: string | null) => {
        await c.query(
          `UPDATE invoice_records SET status = 'issued', invoice_no = $2, issued_at = COALESCE(to_timestamp($3), now()),
             vendor_env = $4, random_number = $5, last_error = NULL WHERE id = $1`, [r.id, no, time, env, random]);
        sum.issued++;
      };
      const fail = async (msg: string, final = false) => {
        const tries = Number(cur.retry_count) + 1;
        const dead = final || tries >= MAX_TRIES;
        await c.query("UPDATE invoice_records SET retry_count = $2, last_error = $3, status = $4 WHERE id = $1",
          [r.id, tries, msg.slice(0, 300), dead ? "failed" : "pending"]);
        if (dead) sum.failed++;
      };
      try {
        if (Number(cur.retry_count) > 0) {
          const q = await amegoPost(cred, "/json/invoice_query", { type: "order", order_id: r.order_no }, fetchImpl);
          const d = q.data as { invoice_number?: string; random_number?: string } | undefined;
          if (q.code === 0 && d?.invoice_number) { await done(d.invoice_number, null, d.random_number ?? null); return; }
          // 只有光貿明確回「查無資料」才開新的；查詢本身出錯時不能確定有沒有開過，留到下次再查
          if (q.code !== NOT_FOUND) { await fail(`光貿 ${q.code}：${q.msg}`); return; }
        }
        const payload = buildF0401({ orderNo: r.order_no, amount: Number(r.amount), plate: r.plate_no ?? "",
          choice: (r.invoice_request ?? { kind: "member" }) as InvoiceChoice });
        const res = await amegoPost(cred, "/json/f0401", payload, fetchImpl);
        if (res.code === 0 && typeof res.invoice_number === "string") {
          await done(res.invoice_number, Number(res.invoice_time) || null, (res.random_number as string) ?? null);
        } else {
          await fail(`光貿 ${res.code}：${res.msg}`, NO_RETRY_CODES.has(res.code));
        }
      } catch (e) {
        if (e instanceof ManualInvoice) await fail(e.message, true);
        else await fail(`連線失敗：${(e as Error).message}`);
      }
    });
  }
  return sum;
}
