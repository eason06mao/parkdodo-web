import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/Forbidden";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecord } from "@/lib/data";
import { dbConfigured, pool } from "@/lib/db";
import { loadDisplay } from "@/lib/displayServer";
import { can } from "@/lib/permissions";
import { DisplayEditor } from "./DisplayEditor";

export const metadata: Metadata = { title: "顯示板文字" };
export const dynamic = "force-dynamic";

export default async function DisplayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const site = await getSiteRecord(user, id);
  if (!site) return <Forbidden title="找不到這個站點" message="站點不存在，或你的帳號沒有這個站點的檢視權限。" />;
  const db = dbConfigured() ? pool() : null;
  const d = await loadDisplay(db, site.code);
  const total = db
    ? Number((await db.query("SELECT total_spaces FROM sites WHERE code = $1", [site.code])).rows[0]?.total_spaces ?? site.totalSpaces)
    : site.totalSpaces;
  const canEdit = can(user, "site.settings", { orgId: site.orgId, siteId: site.id });

  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <nav aria-label="路徑" className="pd-label">
            <Link href="/console">營運總覽</Link> ／ <Link href="/console/sites">場站與設備</Link> ／ <Link href={`/console/sites/${site.id}`}>{site.name}</Link> ／ 顯示板文字
          </nav>
          <h1 className="pd-page-title">顯示板文字・{site.name}</h1>
        </div>
        {d.updatedAt && (
          <p className="pd-label" style={{ margin: 0 }}>
            最後修改：{d.updatedBy ?? "—"}・{new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "short" }).format(new Date(d.updatedAt))}
          </p>
        )}
      </header>
      <DisplayEditor siteId={site.id} totalSpaces={total} initial={d} canEdit={canEdit} />
    </main>
  );
}
