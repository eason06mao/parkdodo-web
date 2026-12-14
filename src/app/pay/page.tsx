import type { Metadata } from "next";
import { brandForSite } from "@/lib/brandingServer";
import { dbConfigured } from "@/lib/db";
import { features } from "@/lib/features";
import { activeProvider } from "@/lib/payments/provider";
import { siteRecords } from "@/lib/mock/tenancy";
import Link from "next/link";
import { PayFlow } from "./PayFlow";

export const metadata: Metadata = { title: "停車繳費" };
export const dynamic = "force-dynamic";

// 車主手機掃場內 QR 進入：/pay?site=TXG001。
// 有雲端資料庫時：真實停車紀錄與計費，付款走目前選定的金流（PAYMENT_PROVIDER；測試區不會真的扣款）。
export default async function PayPage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const { site } = await searchParams;
  // 沒帶站點或站點不存在（例如直接打 pay.parkdodo.tw）：先選停車場，不要默默算到別站
  const sites = siteRecords.filter((x) => x.operationType === "hq_owned");
  const picked = sites.find((x) => x.code === site);
  if (!picked) {
    return (
      <main style={{ maxWidth: 480, margin: "0 auto", padding: "32px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
        <h1 style={{ margin: 0, fontSize: 24 }}>停車繳費</h1>
        <p style={{ margin: 0, color: "#5B6670" }}>請選擇您停放的停車場。場內柱子上的 QR Code 掃描後會直接進入該停車場。</p>
        {sites.map((x) => (
          <Link key={x.code} href={`/pay?site=${x.code}`}
            style={{ display: "block", padding: "18px 20px", borderRadius: 14, border: "1px solid #D9DEE2", background: "#fff", color: "#16252E", textDecoration: "none", fontSize: 18, fontWeight: 600 }}>
            {x.name}
          </Link>
        ))}
        <p style={{ margin: 0, color: "#5B6670", fontSize: 14 }}>客服信箱：service@parkdodo.tw</p>
      </main>
    );
  }
  const code = picked.code;
  const provider = activeProvider();
  const banner = !dbConfigured() ? "模擬環境・不會扣款、不會開立發票"
    : provider.isSandbox() ? `測試環境・使用${provider.label}測試區，不會真的扣款` : null;
  return <PayFlow siteCode={code} siteName={picked.name} paperEnabled={features.cashKiosk}
    brand={await brandForSite(code)} banner={banner}
    methodNames={provider.methodLabels()} providerLabel={provider.label} providerNotice={provider.notice} />;
}
