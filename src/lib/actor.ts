// 寫入稽核欄位（誰開閘、誰產生配對碼、誰改費率）時用的帳號信箱。
//   個人帳號模式：登入者本人的信箱。
//   正式站共用門禁（ADMIN_GATE，個人帳號還沒啟用時）：一律記在公司帳號 service@parkdodo.tw。
//   測試站與本機：「預覽身分」的示範帳號。
import { COMPANY } from "./siteContent";
import { accounts } from "./mock/tenancy";

export function actorEmail(user: { id: string; email?: string }, env: Record<string, string | undefined> = process.env): string {
  if (user.email) return user.email;
  if (env.ADMIN_GATE) return COMPANY.email;
  return accounts.find((a) => a.id === user.id)?.email ?? "";
}
