import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import { cameraSiteCode, watchCamera } from "@/lib/edge/live";
import { siteRecords } from "@/lib/mock/tenancy";
import { can } from "@/lib/permissions";

// GET /api/cameras/:id/live：場內監視器（錄影機通道），後台按「開始看」後每 2 秒讀一次。
//   有最新快照 → 200 image/jpeg（header x-captured-at）；還沒有 → 204（工控機收到要求後約 2–4 秒會開始傳）
// 每次讀取都會讓工控機繼續傳 20 秒；關掉頁面就自動停止。
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!dbConfigured()) return new NextResponse(null, { status: 204 });
  const { id } = await params;
  const user = await getCurrentUser();
  const code = await cameraSiteCode(id);
  const site = code ? siteRecords.find((s) => s.code === code) : undefined;
  if (!site || !can(user, "site.view", { orgId: site.orgId, siteId: site.id })) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  try {
    const snap = await watchCamera(id);
    if (!snap) return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
    return new NextResponse(new Uint8Array(snap.jpeg), {
      headers: { "content-type": "image/jpeg", "cache-control": "no-store", "x-captured-at": snap.capturedAt.toISOString() },
    });
  } catch (e) {
    console.error("[camera live]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
