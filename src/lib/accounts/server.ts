// 後台個人帳號：登入（密碼）→ 兩步驟驗證（驗證碼 App）→ 工作階段（HttpOnly cookie，12 小時）。
// 開關：AUTH_ACCOUNTS=on 且有 AUTH_SECRET（≥32 字元，只放 Secret Manager）才啟用；沒開時沿用原本的門禁（ADMIN_GATE／測試站門禁）。
// 安全規則：
//   - 密碼 scrypt 雜湊；連續錯 5 次鎖 15 分鐘；帳號不存在與密碼錯誤回同一句話
//   - 一律要兩步驟驗證；同一組驗證碼不能重複用；同一次登入驗證碼錯 5 次要重新輸入密碼
//   - cookie 只存隨機 token，資料庫只存 token 的雜湊；登出或停用帳號立即失效
import { pool, tx } from "../db";
import { siteRecords } from "../mock/tenancy";
import type { Principal, RoleBinding, RoleCode } from "../permissions";
import { hashPassword, newSessionToken, openSecret, passwordProblem, sealSecret, tokenHash, verifyPassword, verifyTotp } from "./crypto";

export const SESSION_COOKIE = "pd_session";
export const SESSION_HOURS = 12;
const MAX_PASSWORD_FAILS = 5;
const LOCK_MINUTES = 15;
const MAX_MFA_FAILS = 5;

export class AuthError extends Error {
  constructor(message: string, public status = 401, public code = "invalid") { super(message); }
}

export function accountsMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTH_ACCOUNTS?.trim() === "on" && (env.AUTH_SECRET?.length ?? 0) >= 32;
}

function authSecret(): string {
  const s = process.env.AUTH_SECRET ?? "";
  if (s.length < 32) throw new AuthError("系統尚未設定登入金鑰（AUTH_SECRET）。", 503, "not_configured");
  return s;
}

const normEmail = (e: string) => e.trim().toLowerCase();
const BAD_LOGIN = "帳號或密碼錯誤。";

/** 第 1 步：帳號密碼。成功回傳「待驗證」的工作階段 token（還不能使用後台） */
export async function loginWithPassword(email: string, password: string, meta: { ip?: string; userAgent?: string }): Promise<{ token: string }> {
  if (!email || !password || password.length > 200) throw new AuthError(BAD_LOGIN);
  const u = (await pool().query(
    "SELECT id, password_hash, mfa_secret_ref, status, locked_until FROM users WHERE email = $1", [normEmail(email)])).rows[0];
  const ok = await verifyPassword(password, u?.password_hash);
  if (!u || !u.password_hash) throw new AuthError(BAD_LOGIN);
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    throw new AuthError(`密碼錯誤太多次，帳號暫時鎖定，請 ${LOCK_MINUTES} 分鐘後再試。`, 429, "locked");
  }
  if (!ok) {
    await pool().query(
      `UPDATE users SET failed_login_count = failed_login_count + 1,
         locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END,
         updated_at = now() WHERE id = $1`, [u.id, MAX_PASSWORD_FAILS, LOCK_MINUTES]);
    throw new AuthError(BAD_LOGIN);
  }
  if (u.status !== "active") throw new AuthError("這個帳號已停用，請聯絡管理員。", 403, "disabled");
  if (!u.mfa_secret_ref) throw new AuthError("這個帳號還沒設定兩步驟驗證，請聯絡管理員。", 403, "mfa_not_set");
  await pool().query("UPDATE users SET failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $1", [u.id]);
  const token = newSessionToken();
  await pool().query(
    `INSERT INTO user_sessions (user_id, token_hash, ip_address, user_agent, mfa_verified, expires_at)
     VALUES ($1, $2, $3, $4, false, now() + interval '10 minutes')`,
    [u.id, tokenHash(token), validIp(meta.ip), meta.userAgent?.slice(0, 300) ?? null]);
  return { token };
}

/** 第 2 步：驗證碼。通過後工作階段延長為 12 小時 */
export async function verifyMfa(token: string, code: string): Promise<void> {
  // 注意：錯誤次數要先寫入（交易提交）再回報錯誤；在交易裡直接丟錯會連同次數一起被撤銷
  const outcome = await tx(async (c): Promise<"ok" | "expired" | "bad" | "too_many"> => {
    const s = (await c.query(
      `SELECT s.id, s.mfa_verified, s.mfa_attempts, u.id AS user_id, u.mfa_secret_ref, u.mfa_last_step, u.status
         FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() FOR UPDATE OF s, u`, [tokenHash(token)])).rows[0];
    if (!s || s.status !== "active") return "expired";
    if (s.mfa_verified) return "ok";
    const step = verifyTotp(openSecret(s.mfa_secret_ref, authSecret()), code);
    if (step === null || (s.mfa_last_step !== null && step <= Number(s.mfa_last_step))) {
      const attempts = Number(s.mfa_attempts) + 1;
      if (attempts >= MAX_MFA_FAILS) {
        await c.query("UPDATE user_sessions SET revoked_at = now(), mfa_attempts = $2 WHERE id = $1", [s.id, attempts]);
        return "too_many";
      }
      await c.query("UPDATE user_sessions SET mfa_attempts = $2 WHERE id = $1", [s.id, attempts]);
      return "bad";
    }
    await c.query(
      `UPDATE user_sessions SET mfa_verified = true, expires_at = now() + make_interval(hours => $2) WHERE id = $1`, [s.id, SESSION_HOURS]);
    await c.query("UPDATE users SET mfa_last_step = $2, last_login_at = now(), updated_at = now() WHERE id = $1", [s.user_id, step]);
    return "ok";
  });
  if (outcome === "expired") throw new AuthError("登入已逾時，請重新輸入帳號密碼。", 401, "session_expired");
  if (outcome === "too_many") throw new AuthError("驗證碼錯誤太多次，請重新輸入帳號密碼。", 401, "session_expired");
  if (outcome === "bad") throw new AuthError("驗證碼不正確，請輸入驗證 App 上最新的 6 位數字。", 401, "bad_code");
}

export async function logout(token: string | undefined) {
  if (!token) return;
  await pool().query("UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [tokenHash(token)]);
}

export interface AccountUser extends Principal { label: string; email: string }

const ROLE_LABEL: Partial<Record<RoleCode, string>> = { hq_admin: "總部管理員", hq_ops: "營運主管", hq_support: "現場值班", hq_finance: "財務" };

/** 已通過兩步驟驗證的登入者；沒有或已失效回傳 null */
export async function sessionUser(token: string | undefined): Promise<AccountUser | null> {
  if (!token) return null;
  const rows = (await pool().query(
    `SELECT u.id, u.email, u.display_name, o.code AS org_code, o.org_type, b.role_code, st.code AS site_code
       FROM user_sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN user_role_bindings b ON b.user_id = u.id AND b.revoked_at IS NULL
       LEFT JOIN organizations o ON o.id = b.org_id
       LEFT JOIN sites st ON st.id = b.site_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.mfa_verified AND s.expires_at > now() AND u.status = 'active'`,
    [tokenHash(token)])).rows;
  if (rows.length === 0) return null;
  const bindings: RoleBinding[] = rows.filter((r) => r.role_code && r.org_code).map((r) => ({
    orgId: r.org_code, role: r.role_code as RoleCode,
    ...(r.site_code ? { siteId: siteRecords.find((x) => x.code === r.site_code)?.id ?? `site:${r.site_code}` } : {}),
  }));
  const first = rows[0];
  return {
    id: first.id, name: first.display_name, email: first.email,
    // 只管單一站點的人不算「總部全區」，只看得到自己的站
    isHq: rows.some((r) => r.org_type === "hq" && !r.site_code), bindings,
    label: ROLE_LABEL[bindings[0]?.role] ?? "後台帳號",
  };
}

// ---------- 建立第一個管理員（只在還沒有任何可登入帳號時；頁面本身受門禁保護） ----------

export async function canSetupFirstAdmin(): Promise<boolean> {
  return (await pool().query("SELECT 1 FROM users WHERE password_hash IS NOT NULL LIMIT 1")).rowCount === 0;
}

export async function setupFirstAdmin(i: { name: string; email: string; password: string; totpSecret: string; code: string }): Promise<{ email: string }> {
  const email = normEmail(i.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError("請輸入正確的電子郵件。", 422, "invalid");
  if (!i.name.trim() || i.name.length > 40) throw new AuthError("請輸入姓名（40 字以內）。", 422, "invalid");
  const p = passwordProblem(i.password, email);
  if (p) throw new AuthError(p, 422, "weak_password");
  const step = verifyTotp(i.totpSecret, i.code);
  if (step === null) throw new AuthError("驗證碼不正確：請確認手機已掃描 QR Code，並輸入 App 上最新的 6 位數字。", 422, "bad_code");
  const hash = await hashPassword(i.password);
  const sealed = sealSecret(i.totpSecret, authSecret());
  return tx(async (c) => {
    await c.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    if ((await c.query("SELECT 1 FROM users WHERE password_hash IS NOT NULL LIMIT 1")).rowCount) {
      throw new AuthError("已經有管理員帳號了，請改用登入。", 409, "already_setup");
    }
    const hq = (await c.query("SELECT id FROM organizations WHERE org_type = 'hq' ORDER BY created_at LIMIT 1")).rows[0];
    if (!hq) throw new AuthError("資料庫沒有總部組織。", 500, "no_hq");
    const u = (await c.query(
      `INSERT INTO users (email, display_name, password_hash, mfa_secret_ref, mfa_last_step, status)
       VALUES ($1, $2, $3, $4, $5, 'active')
       ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, password_hash = EXCLUDED.password_hash,
         mfa_secret_ref = EXCLUDED.mfa_secret_ref, mfa_last_step = EXCLUDED.mfa_last_step, status = 'active', updated_at = now()
       RETURNING id`, [email, i.name.trim(), hash, sealed, step])).rows[0];
    await c.query(
      `INSERT INTO user_role_bindings (user_id, org_id, role_code)
       SELECT $1, $2, 'hq_admin' WHERE NOT EXISTS (
         SELECT 1 FROM user_role_bindings WHERE user_id = $1 AND role_code = 'hq_admin' AND revoked_at IS NULL)`, [u.id, hq.id]);
    return { email };
  });
}

function validIp(ip?: string): string | null {
  if (!ip) return null;
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null;
}
