// 帳號權限（真實資料）：停用／恢復／改角色／重設 Google 綁定
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { accountsMode } from "@/lib/accounts/server";
import { STAFF_ROLES, updateStaff, type StaffRole, type StaffUpdate } from "@/lib/accounts/admin";
import { authErrorResponse } from "@/lib/accounts/http";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!accountsMode()) return NextResponse.json({ error: "not_enabled", message: "尚未啟用個人帳號。" }, { status: 409 });
  const user = await getCurrentUser();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const b = (await req.json().catch(() => null)) as { action?: string; role?: string; siteCode?: string | null } | null;
  let u: StaffUpdate;
  if (b?.action === "disable" || b?.action === "enable" || b?.action === "reset_google") u = { action: b.action };
  else if (b?.action === "role" && STAFF_ROLES.some((r) => r.code === b.role)) u = { action: "role", role: b.role as StaffRole, siteCode: b.siteCode || null };
  else return NextResponse.json({ error: "invalid", message: "不支援的操作。" }, { status: 422 });
  try {
    await updateStaff(user.id, id, u);
    return NextResponse.json({ ok: true });
  } catch (e) { return authErrorResponse(e, "accounts update"); }
}
