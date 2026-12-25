import type { Metadata } from "next";
import Link from "next/link";
import { Chip } from "@/components/Chip";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { listSiteCameras } from "@/lib/edge/live";
import { listLiveLanes } from "@/lib/lanesDb";
import { LiveSnapshot } from "../LiveSnapshot";

export const metadata: Metadata = { title: "場內監控" };
export const dynamic = "force-dynamic";

// 場內監控（錄影機通道）：從「即時監控」右上角按鈕另開分頁。平常不傳畫面，按「開始看」才傳，5 分鐘自動停止。
export default async function CamerasPage() {
  const user = await getCurrentUser();
  const codes = dbConfigured() ? (await getSiteRecords(user)).map((s) => s.code) : [];
  const cameras = dbConfigured() ? (await listSiteCameras().catch(() => [])).filter((c) => codes.includes(c.siteCode)) : [];
  const lanes = dbConfigured() ? await listLiveLanes(codes) : [];
  const online = (siteCode: string) => lanes.some((l) => l.siteCode === siteCode && l.online);
  return (
    <main className="pd-main pd-theme-night" style={{ background: "var(--pd-ground)", color: "var(--pd-ink)" }}>
      <header className="pd-page-head">
        <div style={{ display: "flex", alignItems: "baseline", gap: 14, flexWrap: "wrap" }}>
          <h1 className="pd-page-title" style={{ color: "#fff" }}>場內監控</h1>
          <span className="pd-label">平常不傳畫面；按「開始看」才傳，每 2 秒一張，5 分鐘後自動停止</span>
        </div>
        <Link href="/console/monitor" className="pd-btn">回即時監控</Link>
      </header>
      {cameras.length === 0 ? (
        <p className="pd-label">還沒有場內監視器。工控機設定好錄影機（settings.json 的 extraCameras）並換上新版程式後，這裡會自動出現。</p>
      ) : (
        <div className="pd-grid pd-grid-2">
          {cameras.map((c) => (
            <article key={c.id} className="pd-card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Chip>{c.siteName}</Chip>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500, color: "#fff" }}>{c.name || c.code}</h2>
              </div>
              <LiveSnapshot laneId={c.id} laneName={`${c.siteName}・${c.name || c.code}`} online={online(c.siteCode)} endpoint={`/api/cameras/${c.id}/live`} onDemand />
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
