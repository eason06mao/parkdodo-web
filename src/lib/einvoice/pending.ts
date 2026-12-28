// 後台「已收款未開票」：列出待開／失敗的發票紀錄，並可標記「不開立」（例如自己人測試的付款，退款後不開）。
import { pool, tx } from "../db";

export interface UnissuedRow {
  id: string; status: "pending" | "failed"; lastError: string | null; amount: number;
  orderNo: string; plate: string; paidAt: string | null; method: string | null; siteCode: string; siteName: string; orderStatus: string;
}

export async function listUnissued(siteCodes: string[], site?: string): Promise<UnissuedRow[]> {
  const codes = site ? siteCodes.filter((c) => c === site) : siteCodes;
  if (!codes.length) return [];
  const rows = (await pool().query(
    `SELECT ir.id, ir.status, ir.last_error, ir.amount, o.order_no, o.plate_no, o.paid_at, o.method, o.status AS order_status, s.code, s.name
       FROM invoice_records ir
       JOIN payment_orders o ON o.id = ir.payment_order_id
       JOIN sites s ON s.id = o.site_id
      WHERE ir.status IN ('pending', 'failed') AND s.code = ANY($1)
      ORDER BY o.paid_at DESC NULLS LAST LIMIT 300`, [codes])).rows;
  return rows.map((r) => ({
    id: String(r.id), status: r.status, lastError: r.last_error, amount: Number(r.amount), orderNo: r.order_no, plate: r.plate_no ?? "",
    paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null, method: r.method, siteCode: r.code, siteName: r.name, orderStatus: r.order_status,
  }));
}

/** 標記「不開立」：只能對待開／失敗的紀錄；寫入稽核紀錄（誰、何時、原因、前後狀態） */
export async function voidUnissued(id: string, reason: string, actor: string, allowedSiteCodes: string[]): Promise<"ok" | "not_found" | "not_pending"> {
  return tx(async (c) => {
    const r = (await c.query(
      `SELECT ir.id, ir.status, ir.last_error, o.order_no, s.id AS site_id, s.org_id, s.code
         FROM invoice_records ir JOIN payment_orders o ON o.id = ir.payment_order_id JOIN sites s ON s.id = o.site_id
        WHERE ir.id = $1 FOR UPDATE OF ir`, [id])).rows[0];
    if (!r || !allowedSiteCodes.includes(r.code)) return "not_found";
    if (r.status !== "pending" && r.status !== "failed") return "not_pending";
    const note = `不開立：${reason}`.slice(0, 300);
    await c.query("UPDATE invoice_records SET status = 'voided', last_error = $2 WHERE id = $1", [id, note]);
    await c.query(
      `INSERT INTO audit_logs (actor_type, actor_id, org_id, site_id, action, target_type, target_id, reason, before_value, after_value)
       VALUES ('user', $1, $2, $3, 'einvoice.void', 'invoice_record', $4, $5, $6, $7)`,
      [actor, r.org_id, r.site_id, id, reason, JSON.stringify({ status: r.status, order_no: r.order_no, last_error: r.last_error }),
        JSON.stringify({ status: "voided" })]);
    return "ok";
  });
}

/** 排入重新開立時，把次數設為 1（不是 0）：開立程式看到「試過」就會先用訂單編號向光貿查詢，已開過的不會重複開 */
const REQUEUE_TRIES = 1;

/**
 * 「重新開立」：把開立失敗的紀錄改回待開，由每分鐘排程送光貿。寫入稽核紀錄。
 * 只處理：狀態是「失敗」、看得到的站、訂單仍是已付款；已退款但發票金額還沒調整的不排入。回傳實際排入的筆數。
 */
export async function requeueFailed(ids: string[], actor: string, allowedSiteCodes: string[]): Promise<number> {
  if (!ids.length || !allowedSiteCodes.length) return 0;
  return tx(async (c) => {
    const rows = (await c.query(
      `SELECT ir.id, ir.retry_count, ir.last_error, o.order_no, s.id AS site_id, s.org_id
         FROM invoice_records ir JOIN payment_orders o ON o.id = ir.payment_order_id JOIN sites s ON s.id = o.site_id
        WHERE ir.id = ANY($1::uuid[]) AND s.code = ANY($2) AND ir.status = 'failed'
          AND o.status IN ('paid', 'partially_refunded') AND ir.amount <= o.amount - o.refunded_amount
        ORDER BY ir.id FOR UPDATE OF ir`, [ids, allowedSiteCodes])).rows;
    for (const r of rows) {
      await c.query("UPDATE invoice_records SET status = 'pending', retry_count = $2, last_error = '已排入重新開立' WHERE id = $1", [r.id, REQUEUE_TRIES]);
      await c.query(
        `INSERT INTO audit_logs (actor_type, actor_id, org_id, site_id, action, target_type, target_id, reason, before_value, after_value)
         VALUES ('user', $1, $2, $3, 'einvoice.requeue', 'invoice_record', $4, '重新開立', $5, $6)`,
        [actor, r.org_id, r.site_id, r.id,
          JSON.stringify({ status: "failed", order_no: r.order_no, retry_count: r.retry_count, last_error: r.last_error }),
          JSON.stringify({ status: "pending" })]);
    }
    return rows.length;
  });
}
