import type { Metadata } from "next";
import { AnalyticsBoard } from "./AnalyticsBoard";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { ANALYTICS_START, defaultRange, loadAnalytics } from "@/lib/analyticsDb";
import type { Period } from "@/lib/types";

export const metadata: Metadata = { title: "營收與車輛戰情板" };
export const dynamic = "force-dynamic";

const PERIODS: Period[] = ["day", "week", "month", "quarter"];
const isYmd = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

// 有雲端資料庫：真實資料，從 2026-12-25 起算（業主 12/25：之前的測試資料不算）；沒有資料庫（本機開發）：示範資料
export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ period?: string; from?: string; to?: string; site?: string }> }) {
  if (!dbConfigured()) return <AnalyticsBoard />;
  const q = await searchParams;
  const period: Period = PERIODS.includes(q.period as Period) ? (q.period as Period) : "day";
  const def = defaultRange(period);
  const from = isYmd(q.from) && q.from! >= ANALYTICS_START ? q.from! : def.from;
  const to = isYmd(q.to) ? q.to! : def.to;
  const records = (await getSiteRecords(await getCurrentUser())).filter((s) => !s.code.startsWith("DEMO"));
  const allowed = records.map((s) => s.code);
  const site = q.site && allowed.includes(q.site) ? q.site : "";
  const live = await loadAnalytics(site ? [site] : allowed, period, from, to);
  return <AnalyticsBoard key={`${period}-${from}-${to}-${site}`} live={{ ...live, site, siteOptions: records.map((s) => ({ code: s.code, name: s.name })) }} />;
}
