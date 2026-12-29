// 電子發票開立失敗通知：每分鐘排程呼叫。新出現的「開立失敗」合併成一封信，寄成功才標記，同一次失敗不重複寄。
// 只通知正式金流的付款；測試付款開在光貿測試公司，不寄。
import type { Db } from "../edge/service";
import { invoiceErrorHint } from "../einvoice/hints";
import type { SendMail } from "./mailer";

const fmt = (d: Date) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(d);
const LIST_MAX = 20;

export async function checkInvoiceFailures(db: Db, send: SendMail): Promise<{ alerted: number }> {
  const rows = (await db.query(
    `SELECT ir.id, ir.amount, ir.last_error, o.order_no, o.plate_no, o.paid_at, s.name AS site_name
       FROM invoice_records ir
       JOIN payment_orders o ON o.id = ir.payment_order_id
       JOIN sites s ON s.id = o.site_id
       JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
      WHERE ir.status = 'failed' AND ir.failure_alerted_at IS NULL AND pa.environment = 'production'
      ORDER BY o.paid_at DESC NULLS LAST LIMIT 300`)).rows as {
        id: string; amount: string; last_error: string | null; order_no: string; plate_no: string | null; paid_at: Date | null; site_name: string }[];
  if (!rows.length) return { alerted: 0 };
  const total = rows.reduce((a, r) => a + Number(r.amount), 0);
  const lines = rows.slice(0, LIST_MAX).map((r) => [
    `・${r.site_name} ${r.plate_no ?? ""} ${Number(r.amount)} 元${r.paid_at ? `（付款 ${fmt(new Date(r.paid_at))}）` : ""}`,
    `  原因：${invoiceErrorHint(r.last_error) ?? r.last_error ?? "未記錄"}`,
  ].join("\n"));
  const sent = await send({
    subject: `【ParkDodo】${rows.length} 張電子發票開立失敗（${total} 元）`,
    text: [
      "以下付款已收款，但電子發票開立失敗，系統不會再自動重送，請到後台處理：",
      "https://admin.parkdodo.tw/console/invoices",
      "", ...lines,
      ...(rows.length > LIST_MAX ? [`…另外還有 ${rows.length - LIST_MAX} 張，請到後台查看。`] : []),
      "", "提醒：發票字軌兩個月一期，單月、雙月合計到雙月月底為止，請在期末前處理完。",
    ].join("\n"),
  });
  if (!sent) return { alerted: 0 };
  await db.query("UPDATE invoice_records SET failure_alerted_at = now() WHERE id = ANY($1) AND status = 'failed'", [rows.map((r) => r.id)]);
  return { alerted: rows.length };
}
