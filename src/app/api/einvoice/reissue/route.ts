import { NextResponse } from "next/server";
import { actorEmail } from "@/lib/actor";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { requeueFailed } from "@/lib/einvoice/pending";
import { einvoiceSites } from "@/lib/einvoice/sites";
import { can } from "@/lib/permissions";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// POST { ids }：把「開立失敗」的發票重新排入開立（單筆或整批）。這裡不直接呼叫光貿，由每分鐘排程送出。
export async function POST(req: Request) {
  const user = await getCurrentUser();
  const b = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = b?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 300 || !ids.every((x) => typeof x === "string" && UUID.test(x))) {
    return NextResponse.json({ error: "invalid", message: "資料格式不正確，請重新整理後再試。" }, { status: 400 });
  }
  if (!dbConfigured()) return NextResponse.json({ error: "no_db", message: "示範模式不能開立發票。" }, { status: 503 });
  const mine = (await getSiteRecords(user)).filter((s) => can(user, "refund.approve", { orgId: s.orgId, siteId: s.id }));
  if (!mine.length) return NextResponse.json({ error: "forbidden", message: "沒有權限。" }, { status: 403 });
  const enabled = einvoiceSites();
  const codes = mine.map((s) => s.code).filter((c) => enabled.has(c.toUpperCase()));
  const queued = await requeueFailed(ids as string[], actorEmail(user), codes);
  if (!queued) return NextResponse.json({ error: "none", message: "沒有可重新開立的發票（可能已開立、已退款，或該站光貿未啟用）。" }, { status: 409 });
  return NextResponse.json({ ok: true, queued });
}
