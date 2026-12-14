import { PersonaSwitcher } from "@/components/PersonaSwitcher";
import { Sidebar } from "@/components/Sidebar";
import { accountsMode } from "@/lib/accounts/server";
import { getCurrentUser } from "@/lib/auth";
import { getIncidents } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { mockPersonas } from "@/lib/mock/tenancy";
import { accentVars } from "@/lib/branding";
import { brandForUser, editableOrgs } from "@/lib/brandingServer";
import { can } from "@/lib/permissions";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const [incidents, user] = await Promise.all([getIncidents(), getCurrentUser()]);
  const brand = await brandForUser(user);
  const live = dbConfigured();
  const accounts = accountsMode();          // 個人帳號登入：顯示本人姓名與登出
  const prod = !accounts && !!process.env.ADMIN_GATE;   // 正式站共用門禁：共用後台帳密，不顯示預覽身分切換
  // 例外處理還沒接資料庫：有資料庫時不顯示示範件數
  const open = live ? 0 : incidents.filter((i) => i.status === "open").length; // 待處理（未認領）
  const hidden = [
    !can(user, "site.view") && "/console/sites",
    !can(user, "user.manage_org") && "/console/accounts",
    editableOrgs(user).length === 0 && "/console/brand",
  ].filter(Boolean) as string[];
  return (
    <>
      {!prod && !accounts && (
        <div className="pd-mock-banner" role="note">
          {live ? "測試站・已連接資料庫與工控機，金流為測試模式" : "模擬環境・Mock 資料，未連接設備、金流與資料庫"}
          <PersonaSwitcher current={user.id} options={mockPersonas.map((p) => ({ id: p.id, label: p.label }))} />
        </div>
      )}
      <div className="pd-app" style={accentVars(brand.accentColor) as React.CSSProperties}>
        <Sidebar openIncidents={open} hidden={hidden} userName={prod ? "共用管理帳號" : user.name} userRole={prod ? "正式站" : user.label} brand={brand} canLogout={accounts} />
        {children}
      </div>
    </>
  );
}
