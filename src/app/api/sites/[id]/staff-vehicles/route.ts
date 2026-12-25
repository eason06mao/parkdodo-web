// 管理人員車輛名單：新增（POST {plate, label}）、移除（DELETE ?vid=）。工控機約 30 秒內套用。
import { NextResponse } from "next/server";
import { actorEmail } from "@/lib/actor";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecord } from "@/lib/data";
import { dbConfigured, tx } from "@/lib/db";
import { can } from "@/lib/permissions";
import { addStaffVehicle, removeStaffVehicle } from "@/lib/staffVehicles";

export const dynamic = "force-dynamic";

async function guard(id: string) {
  if (!dbConfigured()) return { error: NextResponse.json({ error: "not_enabled", message: "示範模式不能修改。" }, { status: 409 }) };
  const user = await getCurrentUser();
  const site = await getSiteRecord(user, id);
  if (!site) return { error: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  if (!can(user, "site.settings", { orgId: site.orgId, siteId: site.id })) {
    return { error: NextResponse.json({ error: "forbidden", message: "你沒有修改這個站點設定的權限。" }, { status: 403 }) };
  }
  return { user, site };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard((await params).id);
  if ("error" in g) return g.error;
  const b = (await req.json().catch(() => null)) as { plate?: string; label?: string } | null;
  try {
    const r = await tx((c) => addStaffVehicle(c, { siteCode: g.site.code, plate: String(b?.plate ?? ""), label: String(b?.label ?? ""), actor: actorEmail(g.user) }));
    if (!r.ok) return NextResponse.json({ error: "invalid", message: r.message }, { status: 422 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[staff vehicles]", e);
    return NextResponse.json({ error: "server_error", message: "儲存失敗，請再試一次。" }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard((await params).id);
  if ("error" in g) return g.error;
  const vid = new URL(req.url).searchParams.get("vid") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(vid)) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const ok = await tx((c) => removeStaffVehicle(c, { siteCode: g.site.code, id: vid, actor: actorEmail(g.user) }));
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (e) {
    console.error("[staff vehicles]", e);
    return NextResponse.json({ error: "server_error", message: "刪除失敗，請再試一次。" }, { status: 500 });
  }
}
