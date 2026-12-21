import { NextResponse } from "next/server";
import { actorEmail } from "@/lib/actor";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { voidUnissued } from "@/lib/einvoice/pending";
import { can } from "@/lib/permissions";

// POST { id, reason }：把「已收款未開票」標記為不開立（例：自己人測試、已退款）。要填原因，寫入稽核紀錄。
export async function POST(req: Request) {
  const user = await getCurrentUser();
  const b = (await req.json().catch(() => null)) as { id?: string; reason?: string } | null;
  const reason = b?.reason?.trim() ?? "";
  if (!b?.id || !/^\d+$|^[0-9a-f-]{36}$/i.test(b.id)) return NextResponse.json({ error: "invalid" }, { status: 400 });
  if (reason.length < 2) return NextResponse.json({ error: "reason_required", message: "請填寫不開立的原因。" }, { status: 422 });
  if (!dbConfigured()) return NextResponse.json({ error: "no_db" }, { status: 503 });
  const sites = (await getSiteRecords(user)).filter((s) => can(user, "refund.approve", { orgId: s.orgId, siteId: s.id }));
  if (!sites.length) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const r = await voidUnissued(b.id, reason, actorEmail(user), sites.map((s) => s.code));
  if (r === "ok") return NextResponse.json({ ok: true });
  return NextResponse.json({ error: r, message: r === "not_pending" ? "這筆已經不是待開狀態。" : "找不到這筆紀錄。" }, { status: r === "not_found" ? 404 : 409 });
}
