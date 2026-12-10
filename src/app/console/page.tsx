import type { Metadata } from "next";
import Link from "next/link";
import { Chip } from "@/components/Chip";
import { LaneCard } from "@/components/LaneCard";
import { RemoteOpenButton } from "@/components/RemoteOpenDialog";
import { getCurrentUser } from "@/lib/auth";
import { getCashKiosk, getIncidents, getLanes, getSites, getAnalytics, getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { formatDateTime, formatMoney, formatTime } from "@/lib/format";
import { listLiveLanes, type LiveLane } from "@/lib/lanesDb";
import { getSiteSummaries, type LiveSiteSummary } from "@/lib/overviewDb";
import { SiteSelect } from "./SiteSelect";

export const metadata: Metadata = { title: "營運總覽" };
export const dynamic = "force-dynamic"; // 問候語與日期依當下時間

function greeting(hour: number) {
  if (hour < 11) return "早安";
  if (hour < 14) return "午安";
  if (hour < 18) return "午安";
  return "晚安";
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  if (dbConfigured()) {
    const user = await getCurrentUser();
    const codes = (await getSiteRecords(user)).map((s) => s.code);
    const all = await getSiteSummaries(codes);
    const want = (await searchParams).site;
    const site = all.find((s) => s.code === want) ?? all[0];
    const lanes = site ? await listLiveLanes([site.code]) : [];
    return <LiveOverview sites={all} site={site} lanes={lanes} />;
  }
  const [sites, lanes, incidents, kiosk] = await Promise.all([getSites(), getLanes(), getIncidents(), getCashKiosk()]);
  const site = sites[0];
  const open = incidents.filter((i) => i.status === "open");
  const today = getAnalytics("day");
  const last = today.points[today.points.length - 1];
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", hour: "numeric", hour12: false }).format(now));
  const dateText = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "long", day: "numeric", weekday: "long" }).format(now);
  const usedPct = ((site.totalSpaces - site.freeSpaces) / site.totalSpaces) * 100;

  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <div className="pd-label">{dateText}</div>
          <h1 className="pd-serif" style={{ margin: "6px 0 0", fontSize: "var(--pd-fs-display)" }}>
            {greeting(hour)}，{open.length === 0 ? "今天一切運作平穩。" : `有 ${open.length} 件事需要你看一下。`}
          </h1>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <label htmlFor="site" className="pd-sr-only">場站</label>
          <select id="site" className="pd-select" style={{ width: "auto", minWidth: 180 }} defaultValue={site.id}>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}・{s.address}</option>)}
          </select>
          <button type="button" className="pd-btn">人工收費</button>
          <button type="button" className="pd-btn">盤點車輛</button>
        </div>
      </header>

      <section aria-label="今日概況" className="pd-grid pd-grid-4">
        <div className="pd-card">
          <div className="pd-label">剩餘車位</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 10 }}>
            <span className="pd-metric-value">{site.freeSpaces}</span><span className="pd-label">/ {site.totalSpaces}</span>
          </div>
          <div className="pd-meter" style={{ marginTop: 14 }} role="img" aria-label={`使用率 ${usedPct.toFixed(0)}%`}><span style={{ width: `${usedPct}%` }} /></div>
          <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
            <Chip tone="ok">臨停 {site.occupancy.transient}</Chip>
            <Chip tone="info">月租 {site.occupancy.monthly}</Chip>
            <Chip tone="warn">特殊 {site.occupancy.special}</Chip>
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-label">今日營收（示意）</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 10 }}>
            <span className="pd-label">NT$</span><span className="pd-metric-value">{formatMoney(last.transient + last.monthly + last.merchant)}</span>
          </div>
          <div className="pd-label" style={{ marginTop: 14 }}>LINE Pay・信用卡・uTagGo{kiosk ? "・現金" : "（現金預留）"}</div>
        </div>
        <div className="pd-card">
          <div className="pd-label">今日進出（示意）</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 16, marginTop: 10 }}>
            <div><span className="pd-metric-value">{last.entries}</span><span className="pd-label" style={{ marginLeft: 6 }}>進場</span></div>
            <div><span className="pd-mono" style={{ fontSize: 28, fontWeight: 600, color: "var(--pd-muted)" }}>{last.exits}</span><span className="pd-label" style={{ marginLeft: 6 }}>出場</span></div>
          </div>
        </div>
        <div className={open.length ? "pd-card pd-card--warn" : "pd-card"}>
          <div className="pd-label" style={{ color: open.length ? "var(--pd-warn-ink)" : undefined }}>待處理例外</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 10 }}>
            <span className="pd-metric-value" style={{ color: open.length ? "var(--pd-warn-ink)" : undefined }}>{open.length}</span><span className="pd-label">件</span>
          </div>
          <Link href="/console/incidents" style={{ display: "inline-block", marginTop: 14, fontSize: 14, color: "var(--pd-warn-ink)" }}>前往處理 →</Link>
        </div>
      </section>

      <section aria-labelledby="lanes-h" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h2 id="lanes-h" className="pd-section-title">車道即時狀態</h2>
          <Chip tone="ok" dot>全部設備連線正常</Chip>
        </div>
        <div className="pd-grid pd-grid-2">
          {lanes.map((l) => <LaneCard key={l.id} lane={l} />)}
        </div>
      </section>

      <div className="pd-grid pd-grid-3">
        <section aria-labelledby="ex-h" className="pd-card pd-span-2" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 id="ex-h" className="pd-serif" style={{ margin: 0, fontSize: 18 }}>需要你注意</h2>
            <Link href="/console/incidents" style={{ fontSize: 14 }}>全部例外 →</Link>
          </div>
          {open.length === 0 && <p className="pd-label" style={{ margin: 0 }}>目前沒有待處理的例外。</p>}
          {open.slice(0, 3).map((i) => (
            <div key={i.id} style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 14px", borderRadius: 10, background: "#FFFBF5", border: "1px solid #F0DDC4" }}>
              <span className="pd-dot" style={{ background: i.level === "critical" ? "var(--pd-danger)" : "var(--pd-warn)", width: 10, height: 10 }} aria-hidden="true" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>{i.title}</div>
                <div className="pd-label">{i.where}・<span className="pd-mono">{formatTime(i.openedAt)}</span></div>
              </div>
              <Link href={`/console/incidents?id=${i.id}`} className="pd-btn">處理</Link>
            </div>
          ))}
        </section>

        {kiosk ? (
          <section aria-labelledby="kiosk-h" className="pd-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="kiosk-h" className="pd-serif" style={{ margin: 0, fontSize: 18 }}>{kiosk.name}</h2>
              <Chip tone={kiosk.running ? "ok" : "danger"}>{kiosk.running ? "正常運作" : "停止"}</Chip>
            </div>
            <dl style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px 16px", margin: 0, fontSize: 14 }}>
              {[...kiosk.bills, ...kiosk.coins].map((x) => (
                <div key={x.label} style={{ display: "contents" }}>
                  <dt className="pd-label">{x.label}</dt><dd className="pd-mono" style={{ margin: 0, textAlign: "right" }}>{x.count}</dd>
                </div>
              ))}
              <dt className="pd-label">感熱紙</dt><dd style={{ margin: 0, textAlign: "right" }}>{kiosk.paper}</dd>
            </dl>
            <button type="button" className="pd-btn" style={{ alignSelf: "flex-start" }}>重新啟動</button>
          </section>
        ) : (
          <section aria-labelledby="kiosk-r-h" className="pd-card pd-card--reserved" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="kiosk-r-h" className="pd-serif" style={{ margin: 0, fontSize: 18, color: "var(--pd-ink-2)" }}>現金繳費機</h2>
              <Chip>預留・未啟用</Chip>
            </div>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, color: "var(--pd-muted)" }}>本站採無人化、無現金收費。安裝繳費機後在「場站與設備」啟用，這裡會顯示鈔票、硬幣存量與感熱紙狀態。</p>
          </section>
        )}
      </div>
    </main>
  );
}

/** 有雲端資料庫時：真實資料。還沒接上的功能（例外處理）清楚標示，不放示意數字。 */
function LiveOverview({ sites, site, lanes }: { sites: LiveSiteSummary[]; site: LiveSiteSummary | undefined; lanes: LiveLane[] }) {
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", hour: "numeric", hour12: false }).format(now));
  const dateText = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "long", day: "numeric", weekday: "long" }).format(now);
  if (!site) {
    return <main className="pd-main"><h1 className="pd-page-title">營運總覽</h1><p className="pd-label">你的帳號目前沒有可以查看的場站。</p></main>;
  }
  const down = lanes.filter((l) => !l.online);
  const free = site.totalSpaces > 0 ? Math.max(site.totalSpaces - site.inLot.total, 0) : null;
  const usedPct = site.totalSpaces > 0 ? Math.min((site.inLot.total / site.totalSpaces) * 100, 100) : 0;
  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <div className="pd-label">{dateText}</div>
          <h1 className="pd-serif" style={{ margin: "6px 0 0", fontSize: "var(--pd-fs-display)" }}>
            {greeting(hour)}，{down.length === 0 ? "設備都在線上。" : `有 ${down.length} 個車道的工控機需要看一下。`}
          </h1>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <SiteSelect current={site.code} sites={sites.map((s) => ({ code: s.code, label: `${s.name}・${s.address}` }))} />
          <Link href="/console/sessions" className="pd-btn">車輛進出紀錄</Link>
        </div>
      </header>

      <section aria-label="今日概況" className="pd-grid pd-grid-4">
        <div className="pd-card">
          <div className="pd-label">剩餘車位</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 10 }}>
            {free == null
              ? <span className="pd-label">尚未設定車位數</span>
              : <><span className="pd-metric-value">{free}</span><span className="pd-label">/ {site.totalSpaces}</span></>}
          </div>
          {free != null && <div className="pd-meter" style={{ marginTop: 14 }} role="img" aria-label={`使用率 ${usedPct.toFixed(0)}%`}><span style={{ width: `${usedPct}%` }} /></div>}
          <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
            <Chip tone="ok">臨停 {site.inLot.transient}</Chip>
            <Chip tone="info">月租 {site.inLot.monthly}</Chip>
            {site.inLot.other > 0 && <Chip tone="warn">其他 {site.inLot.other}</Chip>}
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-label">今日營收</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 10 }}>
            <span className="pd-label">NT$</span><span className="pd-metric-value">{formatMoney(site.today.revenue)}</span>
          </div>
          <div className="pd-label" style={{ marginTop: 14 }}>線上付款 {site.today.paidCount} 筆</div>
        </div>
        <div className="pd-card">
          <div className="pd-label">今日進出</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 16, marginTop: 10 }}>
            <div><span className="pd-metric-value">{site.today.entries}</span><span className="pd-label" style={{ marginLeft: 6 }}>進場</span></div>
            <div><span className="pd-mono" style={{ fontSize: 28, fontWeight: 600, color: "var(--pd-muted)" }}>{site.today.exits}</span><span className="pd-label" style={{ marginLeft: 6 }}>出場</span></div>
          </div>
          <div className="pd-label" style={{ marginTop: 14 }}>目前場內 {site.inLot.total} 台</div>
        </div>
        <div className="pd-card pd-card--reserved">
          <div className="pd-label">待處理例外</div>
          <div className="pd-label" style={{ marginTop: 10, lineHeight: 1.7 }}>尚未啟用。異常時以「工控機離線通知信」與現場對講處理。</div>
        </div>
      </section>

      <section aria-labelledby="lanes-h" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h2 id="lanes-h" className="pd-section-title">車道即時狀態</h2>
          {lanes.length > 0 && (down.length === 0 ? <Chip tone="ok" dot>工控機全部在線</Chip> : <Chip tone="warn" dot>{down.length} 個車道需注意</Chip>)}
        </div>
        {lanes.length === 0 && <p className="pd-label" style={{ margin: 0 }}>這個場站還沒有車道資料。</p>}
        <div className="pd-grid pd-grid-2">
          {lanes.map((l) => {
            const warn = !l.paired ? "尚未配對工控機" : !l.online ? "工控機離線" : null;
            return (
              <article key={l.id} className={warn ? "pd-card pd-card--warn" : "pd-card"} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Chip tone={l.direction === "entry" ? "ok" : "info"}>{l.direction === "entry" ? "入口" : l.direction === "exit" ? "出口" : "雙向"}</Chip>
                    <h3 style={{ margin: 0, fontSize: 17, fontWeight: 500 }}>{l.name}</h3>
                  </div>
                  <Chip tone={warn ? "warn" : "ok"} dot>{warn ?? "工控機在線"}</Chip>
                </div>
                <dl style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10, margin: 0 }}>
                  <div><dt className="pd-label">最近車牌</dt><dd className="pd-plate" style={{ margin: "4px 0 0", fontSize: 18 }}>{l.lastPlate ?? "—"}</dd></div>
                  <div><dt className="pd-label">辨識時間</dt><dd className="pd-mono" style={{ margin: "6px 0 0" }}>{l.lastAt ? formatTime(l.lastAt) : "—"}</dd></div>
                  <div><dt className="pd-label">工控機最後回報</dt><dd className="pd-mono" style={{ margin: "6px 0 0", fontSize: 13 }}>{l.edgeSeenAt ? formatDateTime(l.edgeSeenAt) : "—"}</dd></div>
                </dl>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <RemoteOpenButton siteId={l.siteId} laneCode={l.code} laneName={`${l.siteName}・${l.name}`} plate={l.lastPlate ?? undefined} />
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
