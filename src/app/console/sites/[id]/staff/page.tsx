import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/Forbidden";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecord } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { can } from "@/lib/permissions";
import { listStaffVehicles } from "@/lib/staffVehicles";
import { StaffVehicles } from "./StaffVehicles";

export const metadata: Metadata = { title: "管理人員車輛" };
export const dynamic = "force-dynamic";

export default async function StaffPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const site = await getSiteRecord(user, id);
  if (!site) return <Forbidden title="找不到這個站點" message="站點不存在，或你的帳號沒有這個站點的檢視權限。" />;
  const list = dbConfigured() ? await listStaffVehicles(site.code) : [];
  const canEdit = dbConfigured() && can(user, "site.settings", { orgId: site.orgId, siteId: site.id });
  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <nav aria-label="路徑" className="pd-label">
            <Link href="/console">營運總覽</Link> ／ <Link href="/console/sites">場站與設備</Link> ／ <Link href={`/console/sites/${site.id}`}>{site.name}</Link> ／ 管理人員車輛
          </nav>
          <h1 className="pd-page-title">管理人員車輛・{site.name}</h1>
        </div>
      </header>
      <StaffVehicles siteId={site.id} list={list} canEdit={canEdit} />
    </main>
  );
}
