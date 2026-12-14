import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { accountsMode, SESSION_COOKIE, sessionUser } from "./accounts/server";
import { mockPersonas } from "./mock/tenancy";
import type { Principal } from "./permissions";

export const PERSONA_COOKIE = "pd_mock_persona";

export type CurrentUser = Principal & { label: string; email?: string };

/**
 * 目前登入者。
 *   個人帳號模式（AUTH_ACCOUNTS=on）：驗證 pd_session（需已通過兩步驟驗證），角色從 user_role_bindings 載入；未登入轉到 /login。
 *   其他情況（測試站門禁、ADMIN_GATE、本機）：沿用「預覽身分」示範帳號。
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  const jar = await cookies();
  if (accountsMode()) {
    const u = await sessionUser(jar.get(SESSION_COOKIE)?.value);
    if (!u) redirect("/login");
    return u;
  }
  const id = jar.get(PERSONA_COOKIE)?.value;
  return mockPersonas.find((p) => p.id === id) ?? mockPersonas[0];
}
