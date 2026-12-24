import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/Forbidden";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { rateSchedules } from "@/lib/mock/tenancy";
import { can } from "@/lib/permissions";
import { dbConfigured, pool } from "@/lib/db";
import { currentSchedule } from "@/lib/edge/service";
import type { RateSchedule } from "@/lib/billing/fee";
import { ManualEntryForm } from "./ManualEntryForm";

export const metadata: Metadata = { title: "人工補登入場" };
export const dynamic = "force-dynamic";

export default async function ManualEntryPage() {
  const user = await getCurrentUser();
  // 試算用「實際收費」的費率版本（資料庫目前生效的那一版），與車主付款、工控機一致；示範模式才用內建資料
  const allowed = (await getSiteRecords(user)).filter((s) => can(user, "session.adjust", { orgId: s.orgId, siteId: s.id }));
  // 用站點代號找資料庫的站（後台站點清單的 id 不一定是資料庫的 id；費率頁也是用代號查）
  const scheduleOf = async (id: string, code: string): Promise<RateSchedule | null> => {
    if (dbConfigured()) {
      const dbId = (await pool().query("SELECT id FROM sites WHERE code = $1", [code])).rows[0]?.id;
      return dbId ? (await currentSchedule(pool(), dbId))?.schedule ?? null : null;
    }
    const m = rateSchedules[id];
    return m ? { base: m.base, promotions: m.promotions } : null;
  };
  const sites = (await Promise.all(allowed.map(async (s) => ({ s, schedule: await scheduleOf(s.id, s.code) }))))
    .filter((x): x is { s: (typeof allowed)[number]; schedule: RateSchedule } => x.schedule !== null);
  if (sites.length === 0) {
    return <Forbidden title="沒有補登權限" message="人工補登入場需要「人工結案、調整紀錄」權限。請聯絡你的管理員。" />;
  }
  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <nav aria-label="路徑" className="pd-label"><Link href="/console">營運總覽</Link> ／ <Link href="/console/sessions">車輛進出紀錄</Link> ／ 人工補登入場</nav>
          <h1 className="pd-page-title">人工補登入場</h1>
        </div>
      </header>
      <ManualEntryForm
        sites={sites.map(({ s, schedule }) => ({ id: s.id, name: s.name, schedule }))}
        operator={user.name}
      />
    </main>
  );
}
