import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { siteRecords } from "@/lib/mock/tenancy";
import { PayError, quoteBySessionRef, searchByPlate, type SiteScope } from "@/lib/payments/parking";
import { allow, clientIp } from "@/lib/payments/rateLimit";
import { mockQuote, mockSearch } from "../_mock";

// POST { plate }：查詢這台車要付多少（雲端計算）。plate 可為完整車牌（可省略 -）或車牌上的 3～4 位數字。
//   完全吻合 → 直接報價；只打數字／有辨識誤差 → 回傳 kind: "choose" 與候選車（車牌部分遮蔽＋照片）
// POST { ref }：車主從候選中選了自己的車
// 繳費入口不分站（12/17 業主決定）：一律搜尋所有自營站（南屯、沙鹿），車主不用選停車場。
//   site 參數只保留給之後的加盟站（非自營站只查自己的站）。
// 每個 IP 10 分鐘最多查 30 次，避免有人用數字掃出場內車輛。
const OWN_SITE_CODES = siteRecords.filter((s) => s.operationType === "hq_owned").map((s) => s.code);

function scopeFor(site?: string): SiteScope {
  const rec = site ? siteRecords.find((s) => s.code === site) : undefined;
  return rec && rec.operationType !== "hq_owned" ? rec.code : OWN_SITE_CODES;
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { site?: string; plate?: string; ref?: string } | null;
  if (!b || (!b.plate && !b.ref)) return NextResponse.json({ error: "invalid", message: "請輸入車牌。" }, { status: 400 });
  if (!allow(`quote:${clientIp(req)}`, 30, 10 * 60_000)) {
    return NextResponse.json({ error: "too_many_requests", message: "查詢太頻繁，請稍後再試，或按出口的對講機求助。" }, { status: 429 });
  }
  if (!dbConfigured()) {
    const r = b.ref ? mockQuote(b.ref.startsWith("mock-2") ? "X**-1234" : "A**-1234") : mockSearch(b.plate ?? "");
    return NextResponse.json(r, { headers: { "cache-control": "no-store" } });
  }
  try {
    const scope = scopeFor(b.site);
    const r = b.ref ? await quoteBySessionRef(scope, b.ref) : await searchByPlate(scope, b.plate!);
    return NextResponse.json(r, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof PayError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
    console.error("[pay quote]", e);
    return NextResponse.json({ error: "server_error", message: "系統忙碌，請再試一次。" }, { status: 500 });
  }
}
