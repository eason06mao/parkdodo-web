import { NextResponse } from "next/server";
import { actorEmail } from "@/lib/actor";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecord } from "@/lib/data";
import { dbConfigured, pool, tx } from "@/lib/db";
import { mergeTexts, validateSettings, validateTexts, validateTotalSpaces, type DisplaySettings } from "@/lib/display";
import { saveDisplay } from "@/lib/displayServer";
import { auditEntries } from "@/lib/mock/tenancy";
import { can } from "@/lib/permissions";

// 儲存 LED 顯示板文字與月租保留設定 → 工控機下次心跳看到設定版本變更就重新下載（約 30 秒內生效）
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const site = await getSiteRecord(user, id);
  if (!site) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!can(user, "site.settings", { orgId: site.orgId, siteId: site.id })) {
    return NextResponse.json({ error: "forbidden", message: "你沒有修改這個站點設定的權限。" }, { status: 403 });
  }
  const b = (await req.json().catch(() => null)) as (Partial<DisplaySettings> & { totalSpaces?: number }) | null;
  if (!b || typeof b !== "object" || !b.texts) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const texts = mergeTexts(b.texts);
  const s: DisplaySettings = {
    texts,
    monthlyReserve: Number(b.monthlyReserve),
    reserveFrom: String(b.reserveFrom ?? ""),
    reserveUntil: String(b.reserveUntil ?? ""),
    fullBlocksEntry: b.fullBlocksEntry !== false,
  };
  // 車位數以雲端資料庫為準（示範資料的數字可能不是現場的）
  const current = dbConfigured()
    ? Number((await pool().query("SELECT total_spaces FROM sites WHERE code = $1", [site.code])).rows[0]?.total_spaces ?? site.totalSpaces)
    : site.totalSpaces;
  const total = b.totalSpaces === undefined ? current : Number(b.totalSpaces);
  const problem = validateTotalSpaces(total) ?? validateTexts(texts) ?? validateSettings(s, total);
  if (problem) return NextResponse.json({ error: "invalid", message: problem }, { status: 422 });

  const ok = dbConfigured()
    ? await tx((c) => saveDisplay(c, site.code, s, actorEmail(user), total !== current ? total : undefined)).catch((e) => { console.error("[display db]", e); return null; })
    : await saveDisplay(null, site.code, s, actorEmail(user));
  if (ok === null) return NextResponse.json({ error: "server_error", message: "寫入雲端資料庫失敗，請再試一次。" }, { status: 500 });
  if (!ok) return NextResponse.json({ error: "not_found" }, { status: 404 });

  auditEntries.unshift({ at: new Date().toISOString(), actor: user.name, action: total !== current ? `修改顯示板與總車位（${current}→${total}）` : "修改顯示板文字", target: site.name, orgId: site.orgId });
  return NextResponse.json({ ok: true, mock: !dbConfigured() });
}
