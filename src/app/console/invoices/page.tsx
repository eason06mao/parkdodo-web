import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { einvoiceSites } from "@/lib/einvoice/sites";
import { listUnissued } from "@/lib/einvoice/pending";
import { formatDateTime, formatMoney } from "@/lib/format";
import { VoidButton } from "./VoidButton";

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
          {live ? `共 ${rows.length} 筆、${formatMoney(total)}。站點光貿啟用前，發票留在這裡；啟用並設好金鑰後，系統每分鐘自動補開。自己人測試、已退款的付款可標記「不開立」（要填原因、留稽核紀錄）。`
            : "示範模式（未連線雲端資料庫）"}
        </p>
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
                  <td style={{ maxWidth: 280 }}>
                    <strong>{r.status === "failed" ? "開立失敗" : "待開"}</strong>
                    {r.lastError && <div className="pd-label" style={{ marginTop: 2 }}>{r.lastError}</div>}
                  </td>
                  <td><VoidButton id={r.id} label={`${r.plate} ${formatMoney(r.amount)}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
