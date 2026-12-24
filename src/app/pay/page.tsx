import type { Metadata } from "next";
import { brandForSite } from "@/lib/brandingServer";
import { dbConfigured } from "@/lib/db";
import { activeProvider } from "@/lib/payments/provider";
import { PayFlow } from "./PayFlow";
import { loadPublicRates } from "@/lib/billing/publicRate";
import { existsSync } from "node:fs";
import path from "node:path";

/** 業主提供的官方付款標誌（放 public/pay-logos/<key>.svg 或 .png），有檔才用 */
function methodLogos(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["creditcard", "linepay", "jkopay", "applepay", "googlepay"]) {
    for (const ext of ["svg", "png"]) {
      if (existsSync(path.join(process.cwd(), "public", "pay-logos", `${key}.${ext}`))) { out[key] = `/pay-logos/${key}.${ext}`; break; }
    }
  }
  return out;
}

export const metadata: Metadata = { title: "停車繳費" };
export const dynamic = "force-dynamic";

// 車主手機掃場內 QR 進入：pay.parkdodo.tw（舊 QR 的 ?site=TXG001 仍可用，但不影響查詢）。
// 12/17 業主決定：繳費入口不分南屯、沙鹿，車主只輸入車牌，雲端自動找出是哪一站。
// 付款走目前選定的金流（PAYMENT_PROVIDER；測試區不會真的扣款）。
export default async function PayPage() {
  const provider = activeProvider();
  const banner = !dbConfigured() ? "模擬環境・不會扣款、不會開立發票"
    : provider.isSandbox() ? `測試環境・使用${provider.label}測試區，不會真的扣款` : null;
  const brand = await brandForSite("TXG001");   // 兩站同屬總部，品牌相同
  const rates = await loadPublicRates();
  return <PayFlow rates={rates} logoUrl={brand.logoUrl} banner={banner}
    methodNames={provider.methodLabels()} methodLogos={methodLogos()} providerLabel={provider.label} providerNotice={provider.notice} />;
}
