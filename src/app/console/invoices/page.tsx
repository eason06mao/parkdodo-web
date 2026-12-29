import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { einvoiceSites } from "@/lib/einvoice/sites";
import { listUnissued } from "@/lib/einvoice/pending";
import { invoiceErrorHint } from "@/lib/einvoice/hints";
import { formatDateTime, formatMoney } from "@/lib/format";
import { VoidButton } from "./VoidButton";
import { ReconcileButton } from "./ReconcileButton";
import { ReissueButton } from "./ReissueButton";
import { CarrierButton } from "./CarrierButton";
import { pool } from "@/lib/db";

export const metadata: Metadata = { title: "發票待開" };
export const dynamic = "force-dynamic";

// 已收款、還沒開出電子發票的訂單（待開／失敗）。南屯光貿啟用前的收款會停在這裡，啟用後自動補開。
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const { site } = await searchParams;
  const sites = await getSiteRecords(await getCurrentUser());
  const live = dbConfigured();
  const rows = live ? await listUnissued(sites.map((s) => s.code), site || undefined) : [];
  const enabled = einvoiceSites();
  const total = rows.reduce((a, r) => a + r.amount, 0);
  // 只有光貿已啟用的站、狀態是「開立失敗」的才能重新開立（待開的系統會自己送）
  const canReissue = (r: (typeof rows)[number]) => r.status === "failed" && enabled.has(r.siteCode.toUpperCase());
  const failed = rows.filter(canReissue);
  const failedTotal = failed.reduce((a, r) => a + r.amount, 0);
  const runs = live ? (await pool().query("SELECT run_date::text AS day, ran_at, ok, summary FROM reconcile_runs ORDER BY run_date DESC LIMIT 7").catch(() => ({ rows: [] }))).rows : [];
  // 12/30 業主：每天實際收了幾筆（台北時間當天付款成功的 TapPay 正式訂單，含之後退款的）
  const daily = new Map<string, { n: number; sum: number }>(live ? (await pool().query(
    `SELECT (o.paid_at AT TIME ZONE 'Asia/Taipei')::date::text AS day, count(*)::int AS n, COALESCE(sum(o.amount), 0)::int AS sum
       FROM payment_orders o JOIN payment_provider_accounts a ON a.id = o.provider_account_id
      WHERE a.provider = 'tappay' AND a.environment = 'production' AND o.paid_at IS NOT NULL
        AND o.status IN ('paid', 'refunded', 'partially_refunded', 'refunding')
        AND o.paid_at >= now() - interval '10 days'
      GROUP BY 1`).catch(() => ({ rows: [] }))).rows.map((r: { day: string; n: number; sum: number }) => [r.day, { n: r.n, sum: r.sum }] as const) : []);
  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <nav aria-label="路徑" className="pd-label"><Link href="/console">營運總覽</Link> ／ 發票待開</nav>
          <h1 className="pd-page-title">已收款、未開發票</h1>
        </div>
      </header>

      <section className="pd-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href="/console/invoices" className={`pd-btn${!site ? " pd-btn--primary" : ""}`}>全部</Link>
          {sites.filter((s) => s.operationType === "hq_owned").map((s) => (
            <Link key={s.code} href={`/console/invoices?site=${s.code}`} className={`pd-btn${site === s.code ? " pd-btn--primary" : ""}`}>
              {s.name}{enabled.has(s.code) ? "" : "（光貿未啟用）"}
            </Link>
          ))}
        </div>
        <p className="pd-label" style={{ margin: 0 }}>
          {live ? `共 ${rows.length} 筆、${formatMoney(total)}。站點光貿啟用前，發票留在這裡；啟用並設好金鑰後，系統每分鐘自動補開。自己人測試、已退款的付款可標記「不開立」（要填原因、留稽核紀錄）。「開立失敗」是試過多次仍不成功，排除原因後要按「重新開立」才會再送。`
            : "示範模式（未連線雲端資料庫）"}
        </p>
        <ReissueButton primary ids={failed.map((r) => r.id)} label={`重新開立失敗的 ${failed.length} 筆`}
          summary={`${failed.length} 筆、共 ${formatMoney(failedTotal)}（測試款請先標「不開立」）`} />
      </section>

      <section className="pd-card" style={{ padding: 0, overflow: "hidden" }}>
        <div className="pd-table-wrap">
          <table className="pd-table">
            <thead><tr><th>付款時間</th><th>站點</th><th>車牌</th><th className="pd-num">金額</th><th>付款方式</th><th>訂單</th><th>發票狀態</th><th></th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--pd-muted)" }}>沒有待開的發票</td></tr>}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.paidAt ? formatDateTime(r.paidAt) : "—"}</td>
                  <td>{r.siteName}</td>
                  <td className="pd-mono">{r.plate}</td>
                  <td className="pd-num">{formatMoney(r.amount)}</td>
                  <td>{r.method ?? "—"}</td>
                  <td className="pd-mono" style={{ fontSize: 12 }}>{r.orderNo}</td>
                  <td style={{ minWidth: 220, maxWidth: 280, whiteSpace: "normal" }}>
                    <strong>{r.status === "failed" ? "開立失敗" : "待開"}</strong>
                    {invoiceErrorHint(r.lastError) && <div style={{ marginTop: 2, fontSize: 13 }}>{invoiceErrorHint(r.lastError)}</div>}
                    {r.lastError && <div className="pd-label" style={{ marginTop: 2 }}>{r.lastError}</div>}
                  </td>
                  <td style={{ whiteSpace: "normal" }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {canReissue(r) && <ReissueButton ids={[r.id]} label="重新開立" summary={`${r.plate} ${formatMoney(r.amount)}`} />}
                      {canReissue(r) && !r.company && <CarrierButton id={r.id} label={`${r.plate} ${formatMoney(r.amount)}`} current={r.carrier} />}
                      <VoidButton id={r.id} label={`${r.plate} ${formatMoney(r.amount)}`} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="pd-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2 className="pd-section-title" style={{ margin: 0 }}>TapPay 每日對帳</h2>
        <p className="pd-label" style={{ margin: 0 }}>
          每天下午 1:30 後自動比對最近 3 天的 TapPay 交易、系統訂單與發票，結果寄到 service@parkdodo.tw。
          「當天付款」是那天付款成功的筆數與金額；「近 3 天比對」是對帳時往回看 72 小時，TapPay 交易（含失敗後重付）裡有幾筆與系統一致。在 TapPay 後台退款後，系統會自動處理發票：同一期全額退款 → 作廢；部分退款或跨期 → 開折讓單；還沒開的發票 → 改金額或不開立。
        </p>
        {live && <ReconcileButton />}
        <div className="pd-table-wrap">
          <table className="pd-table">
            <thead><tr><th>日期</th><th>結果</th><th className="pd-num">當天付款</th><th className="pd-num">當天金額</th><th className="pd-num">近 3 天比對</th><th className="pd-num">退款</th><th>需要處理</th></tr></thead>
            <tbody>
              {runs.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 20, color: "var(--pd-muted)" }}>還沒有對帳紀錄</td></tr>}
              {runs.map((r) => {
                const s = r.summary ?? {};
                const issues: string[] = s.issues ?? (s.error ? [`對帳失敗：${s.error}`] : []);
                return (
                  <tr key={r.day}>
                    <td>{r.day}</td>
                    <td>{r.ok ? (issues.length ? "⚠️ 有異常" : "✅ 正常") : "❌ 失敗"}</td>
                    <td className="pd-num">{daily.get(r.day)?.n ?? 0} 筆</td>
                    <td className="pd-num">{formatMoney(daily.get(r.day)?.sum ?? 0)}</td>
                    <td className="pd-num" title="對帳時往回看 72 小時：TapPay 交易數（含失敗後重付）與系統一致的筆數">
                      {s.tappayCount == null ? "—" : `一致 ${s.matched ?? "—"}／${s.tappayCount}`}</td>
                    <td className="pd-num">{s.refundsDetected?.length ?? "—"}</td>
                    <td style={{ maxWidth: 420 }}>{issues.length ? issues.slice(0, 5).map((x, i) => <div key={i} className="pd-label">{x}</div>) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
