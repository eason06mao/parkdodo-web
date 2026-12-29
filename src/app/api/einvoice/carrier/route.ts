import { NextResponse } from "next/server";
import { actorEmail } from "@/lib/actor";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { changeCarrier, parseCarrierChange } from "@/lib/einvoice/pending";
import { einvoiceSites } from "@/lib/einvoice/sites";
import { can } from "@/lib/permissions";

const MSG = {
  not_found: "找不到這筆紀錄，或該站光貿未啟用。",
  not_failed: "這筆已經不是「開立失敗」，請重新整理。",
  company: "統一編號發票不能改載具，請到光貿後台處理。",
  refunded: "這筆有退款還沒處理，請先執行「立即對帳」。",
} as const;

// POST { id, kind, value, reason }：修改開立失敗發票的載具（手機條碼／Email／捐贈／無載具），並排入重新開立。寫入稽核紀錄。
export async function POST(req: Request) {
  const user = await getCurrentUser();
  const b = (await req.json().catch(() => null)) as { id?: unknown; kind?: unknown; value?: unknown; reason?: unknown } | null;
  const id = typeof b?.id === "string" ? b.id : "";
  const reason = typeof b?.reason === "string" ? b.reason.trim().slice(0, 200) : "";
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "invalid", message: "資料格式不正確。" }, { status: 400 });
  const parsed = parseCarrierChange(b?.kind, b?.value);
  if ("error" in parsed) return NextResponse.json({ error: "invalid", message: parsed.error }, { status: 422 });
  if (reason.length < 2) return NextResponse.json({ error: "reason_required", message: "請填寫修改的原因。" }, { status: 422 });
  if (!dbConfigured()) return NextResponse.json({ error: "no_db", message: "示範模式不能修改。" }, { status: 503 });
  const mine = (await getSiteRecords(user)).filter((s) => can(user, "refund.approve", { orgId: s.orgId, siteId: s.id }));
  if (!mine.length) return NextResponse.json({ error: "forbidden", message: "沒有權限。" }, { status: 403 });
  const enabled = einvoiceSites();
  const r = await changeCarrier(id, parsed.choice, reason, actorEmail(user), mine.map((s) => s.code).filter((c) => enabled.has(c.toUpperCase())));
  if (r === "ok") return NextResponse.json({ ok: true });
  return NextResponse.json({ error: r, message: MSG[r] }, { status: r === "not_found" ? 404 : 409 });
}
