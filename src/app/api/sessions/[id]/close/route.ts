// 後台「人工出場」：車已經離開但系統沒記到（遙控器放行、設備故障…），由人工結束停車紀錄；可同時記現金收款。
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { dbConfigured, tx } from "@/lib/db";
import { siteRecords } from "@/lib/mock/tenancy";
import { can } from "@/lib/permissions";
import { MANUAL_EXIT_REASONS } from "@/lib/manualExit";

export const dynamic = "force-dynamic";


export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!dbConfigured()) return NextResponse.json({ error: "not_enabled", message: "示範模式不能人工出場。" }, { status: 409 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const user = await getCurrentUser();
  const b = (await req.json().catch(() => null)) as { reason?: string; cash?: number; note?: string; exitAt?: string } | null;
  const reason = b?.reason && MANUAL_EXIT_REASONS[b.reason];
  if (!reason) return NextResponse.json({ error: "invalid", message: "請選擇原因。" }, { status: 422 });
  const cash = b?.cash == null || b.cash === 0 ? 0 : Number(b.cash);
  if (!Number.isInteger(cash) || cash < 0 || cash > 100000) return NextResponse.json({ error: "invalid", message: "現金金額需為整數。" }, { status: 422 });
  if (b?.reason === "cash" && cash <= 0) return NextResponse.json({ error: "invalid", message: "請填收到的現金金額。" }, { status: 422 });
  const note = (b?.note ?? "").trim().slice(0, 200);
  if (b?.reason === "other" && !note) return NextResponse.json({ error: "invalid", message: "選「其他」請寫說明。" }, { status: 422 });
  const exitAt = b?.exitAt ? new Date(b.exitAt) : new Date();
  if (Number.isNaN(exitAt.getTime()) || exitAt.getTime() > Date.now() + 60_000) return NextResponse.json({ error: "invalid", message: "出場時間不正確。" }, { status: 422 });

  try {
    const r = await tx(async (c) => {
      const s = (await c.query(
        `SELECT p.id, p.plate_no, p.entry_at, p.status, st.code, st.id AS site_id FROM parking_sessions p JOIN sites st ON st.id = p.site_id WHERE p.id = $1 FOR UPDATE`, [id])).rows[0];
      if (!s) return { status: 404, message: "找不到這筆紀錄。" };
      const site = siteRecords.find((x) => x.code === s.code);
      if (!site || !can(user, "session.adjust", { orgId: site.orgId, siteId: site.id })) return { status: 403, message: "你沒有人工出場的權限。" };
      if (!["open", "paid", "exiting", "exception"].includes(s.status)) return { status: 409, message: "這台車已經出場了。" };
      const at = exitAt < s.entry_at ? s.entry_at : exitAt;
      const fullNote = [reason, cash ? `現金 ${cash} 元` : "", note].filter(Boolean).join("；");
      await c.query(
        `UPDATE parking_sessions SET status = 'closed', exit_at = $2, exit_note = $3, total_charged = total_charged + $4, updated_at = now() WHERE id = $1`,
        [id, at, `人工出場：${fullNote}`, cash]);
      if (cash) await c.query("INSERT INTO cash_receipts (session_id, site_id, amount, received_by, note) VALUES ($1, $2, $3, $4, $5)",
        [id, s.site_id, cash, user.email ?? user.name, note || null]);
      await c.query("UPDATE exit_authorizations SET status = 'used', used_at = $2 WHERE session_id = $1 AND status = 'active'", [id, at]);
      await c.query("UPDATE edge_gateways SET config_version = config_version + 1 WHERE site_id = $1 AND status <> 'retired'", [s.site_id]);
      await c.query(
        `INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, after_value)
         VALUES ('user', $1, 'session.manual_exit', 'parking_session', $2, $3)`,
        [user.email ?? user.name, id, JSON.stringify({ plate: s.plate_no, reason, cash, note, exitAt: at })]);
      return { status: 200, plate: s.plate_no as string };
    });
    if (r.status !== 200) return NextResponse.json({ error: "rejected", message: r.message }, { status: r.status });
    return NextResponse.json({ ok: true, plate: r.plate });
  } catch (e) {
    console.error("[manual exit]", e);
    return NextResponse.json({ error: "server_error", message: "儲存失敗，請再試一次。" }, { status: 500 });
  }
}
