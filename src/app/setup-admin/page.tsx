import type { Metadata } from "next";
import { accountsMode, canSetupFirstAdmin } from "@/lib/accounts/server";
import { dbConfigured } from "@/lib/db";
import { SetupAdminForm } from "./SetupAdminForm";

export const metadata: Metadata = { title: "建立第一個管理員帳號" };
export const dynamic = "force-dynamic";

// 建立第一個管理員帳號（一次性）。受共用門禁保護；建好、且啟用個人帳號登入後，這頁就不能再用。
export default async function SetupAdminPage() {
  let state: "ready" | "done" | "enabled" | "no_secret" | "no_db" = "ready";
  if (accountsMode()) state = "enabled";
  else if (!dbConfigured()) state = "no_db";
  else if ((process.env.AUTH_SECRET?.length ?? 0) < 32) state = "no_secret";
  else if (!(await canSetupFirstAdmin())) state = "done";
  const msg: Record<Exclude<typeof state, "ready">, string> = {
    enabled: "個人帳號登入已啟用，這個頁面已關閉。",
    done: "管理員帳號已經建立過了。下一步：設定 AUTH_ACCOUNTS=on 並重新部署，就會改用個人帳號登入。",
    no_secret: "系統還沒有登入金鑰（AUTH_SECRET）。請先執行 scripts/gcp-auth-secret.sh 並重新部署。",
    no_db: "這個環境沒有資料庫。",
  };
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "48px 20px", display: "flex", flexDirection: "column", gap: 20 }}>
      <h1 className="pd-serif" style={{ margin: 0, fontSize: 28 }}>建立第一個管理員帳號</h1>
      {state === "ready" ? <SetupAdminForm /> : <p style={{ margin: 0 }}>{msg[state]}</p>}
    </main>
  );
}
