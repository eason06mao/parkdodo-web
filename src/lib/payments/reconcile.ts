// TapPay 每日對帳（12/24 業主）：每天台北時間 13:30 之後跑一次（TapPay 建議隔天下午 1 點後對帳），
// 比對最近 3 天 TapPay 交易紀錄 ↔ 系統訂單 ↔ 電子發票，並偵測 TapPay 後台做的退款 → 更新訂單、作廢／折讓發票。
// 結果存 reconcile_runs，並寄信到 service@parkdodo.tw。
import { pool, tx } from "../db";
import { loadTappayConfig, listRecords, type TappayConfig, type TradeRecord } from "./tappay/client";
import { adjustRefundedInvoices, type AdjustSummary } from "../einvoice/adjust";
import type { SendMail } from "../alerts/mailer";

export interface ReconcileReport {
  window: { from: string; to: string };
  tappayCount: number; matched: number;
  refundsDetected: { orderNo: string; refunded: number }[];
  issues: string[];
  unissuedInvoices: number;
  invoices: AdjustSummary;
}

const SUCCESS = new Set([0, 1, 2, 3]);
const fmt = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");

/** 對帳一次（不管今天跑過沒有） */
export async function reconcileOnce(cfg: TappayConfig, opts: { now?: number; days?: number; list?: typeof listRecords; fetchImpl?: typeof fetch } = {}): Promise<ReconcileReport> {
  const now = opts.now ?? Date.now();
  const start = now - (opts.days ?? 3) * 86_400_000;
  const records: TradeRecord[] = await (opts.list ?? listRecords)(cfg, start, now);
  const mine = records.filter((r) => /^PD[A-Z0-9]{8,23}$/.test(r.order_number ?? ""));
  const issues: string[] = [];
  const refundsDetected: ReconcileReport["refundsDetected"] = [];
  let matched = 0;

  // 同一訂單可能有多筆（失敗後再試），取成功的那筆
  const byOrder = new Map<string, TradeRecord>();
  for (const r of mine) {
    const prev = byOrder.get(r.order_number);
    if (!prev || (SUCCESS.has(Number(r.record_status)) && !SUCCESS.has(Number(prev.record_status)))) byOrder.set(r.order_number, r);
  }

  for (const [orderNo, r] of byOrder) {
    const o = (await pool().query("SELECT id, status, amount, refunded_amount FROM payment_orders WHERE order_no = $1", [orderNo])).rows[0];
    const ok = SUCCESS.has(Number(r.record_status));
    if (!o) { if (ok) issues.push(`TapPay 有成功交易、系統查無訂單：${orderNo}（${r.amount} 元）`); continue; }
    if (!ok) continue;
    if (Number(r.amount) !== Number(o.amount)) issues.push(`金額不符：${orderNo} TapPay ${r.amount} 元、系統 ${o.amount} 元`);
    if (!["paid", "refunded", "partially_refunded", "refunding"].includes(o.status)) {
      issues.push(`TapPay 已付款、系統訂單是「${o.status}」：${orderNo}（${r.amount} 元）`);
      continue;
    }
    matched++;
    const refunded = Math.min(Number(r.refund_amount ?? 0), Number(o.amount));
    if (refunded > Number(o.refunded_amount)) {
      const next = refunded >= Number(o.amount) ? "refunded" : "partially_refunded";
      await tx(async (c) => {
        await c.query(
          `UPDATE payment_orders SET refunded_amount = $2, refunded_at = now(),
             status = CASE WHEN status = $3 THEN status ELSE $3 END WHERE id = $1`, [o.id, refunded, next]);
        await c.query(
          `INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, reason, before_value, after_value)
           VALUES ('system', 'tappay-reconcile', 'payment.refund_detected', 'payment_order', $1, $2, $3, $4)`,
          [o.id, `TapPay 對帳偵測到退款 ${refunded} 元`, JSON.stringify({ status: o.status, refunded_amount: Number(o.refunded_amount) }),
           JSON.stringify({ status: next, refunded_amount: refunded })]);
      });
      refundsDetected.push({ orderNo, refunded });
    }
  }

  // 系統說已付款、TapPay 卻沒有成功紀錄（只看同一環境、這段時間內付款的訂單）
  const ours = (await pool().query(
    `SELECT o.order_no, o.amount FROM payment_orders o JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
      WHERE pa.provider = 'tappay' AND pa.environment = $1 AND o.status IN ('paid','refunded','partially_refunded')
        AND o.paid_at >= to_timestamp($2 / 1000.0) AND o.paid_at < to_timestamp($3 / 1000.0) - interval '10 minutes'`,
    [cfg.env, start, now])).rows;
  for (const o of ours) {
    const r = byOrder.get(o.order_no);
    if (!r || !SUCCESS.has(Number(r.record_status))) issues.push(`系統已付款、TapPay 查無成功交易：${o.order_no}（${o.amount} 元）`);
  }

  const invoices = await adjustRefundedInvoices(opts.fetchImpl);
  const unissuedInvoices = Number((await pool().query(
    `SELECT count(*) FROM invoice_records ir JOIN payment_orders o ON o.id = ir.payment_order_id
      WHERE ir.status IN ('pending','failed') AND o.paid_at < now() - interval '1 day'`)).rows[0].count);
  if (unissuedInvoices > 0) issues.push(`付款超過一天仍未開發票：${unissuedInvoices} 張，請到後台「發票待開」處理`);
  const failedAdjust = (await pool().query(
    `SELECT ir.invoice_no, ir.adjust_error FROM invoice_records ir WHERE ir.adjust_error IS NOT NULL LIMIT 20`)).rows;
  for (const f of failedAdjust) issues.push(`發票 ${f.invoice_no ?? "（未開）"} 退款處理失敗：${f.adjust_error}`);

  return { window: { from: fmt(start), to: fmt(now) }, tappayCount: mine.length, matched, refundsDetected, issues, unissuedInvoices, invoices };
}

export function reportText(r: ReconcileReport): { subject: string; text: string } {
  const bad = r.issues.length > 0;
  const lines = [
    `對帳期間：${r.window.from} ～ ${r.window.to}（台北時間）`,
    `TapPay 交易 ${r.tappayCount} 筆，與系統一致 ${r.matched} 筆`,
    `偵測到退款 ${r.refundsDetected.length} 筆${r.refundsDetected.map((x) => `\n  - ${x.orderNo}：已退 ${x.refunded} 元`).join("")}`,
    `發票處理：作廢 ${r.invoices.voided}、折讓 ${r.invoices.allowance}、改為不開立 ${r.invoices.notIssued}、改金額 ${r.invoices.reduced}、失敗 ${r.invoices.failed}`,
    `付款超過一天仍未開發票：${r.unissuedInvoices} 張（後台「發票待開」可查）`,
    "",
    bad ? `⚠️ 需要處理（${r.issues.length}）：\n${r.issues.map((x) => `  - ${x}`).join("\n")}` : "✅ 沒有異常",
  ];
  return { subject: `${bad ? "⚠️ " : ""}ParkDodo 每日對帳 ${r.window.to.slice(0, 10)}${bad ? `：${r.issues.length} 項待處理` : "：正常"}`, text: lines.join("\n") };
}

/** 每分鐘排程呼叫：台北 13:30 之後、今天還沒跑過才跑 */
export async function maybeDailyReconcile(sendMail: SendMail, now = Date.now()): Promise<"skipped" | "ran" | "no_config"> {
  const t = new Date(now + 8 * 3600_000);
  if (t.getUTCHours() * 60 + t.getUTCMinutes() < 13 * 60 + 30) return "skipped";
  const cfg = loadTappayConfig();
  if (!cfg) return "no_config";
  const day = t.toISOString().slice(0, 10);
  const claim = await pool().query("INSERT INTO reconcile_runs (run_date) VALUES ($1) ON CONFLICT DO NOTHING RETURNING run_date", [day]);
  if (!claim.rowCount) return "skipped";
  try {
    const r = await reconcileOnce(cfg, { now });
    await pool().query("UPDATE reconcile_runs SET ok = true, summary = $2, ran_at = now() WHERE run_date = $1", [day, JSON.stringify(r)]);
    await sendMail(reportText(r)).catch((e) => console.error("[reconcile mail]", e));
  } catch (e) {
    const msg = (e as Error).message;
    await pool().query("UPDATE reconcile_runs SET ok = false, summary = $2, ran_at = now() WHERE run_date = $1", [day, JSON.stringify({ error: msg })]);
    await sendMail({ subject: "⚠️ ParkDodo 每日對帳失敗", text: `對帳沒有完成：${msg}\n系統明天會再試；也可以到後台「發票待開」按「立即對帳」。` }).catch(() => {});
  }
  return "ran";
}
