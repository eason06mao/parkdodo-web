// 後台「用 Google 登入」（OpenID Connect 授權碼流程）。
// 只有在後台「帳號權限」開通過的 Email 才能登入；第一個管理員由 AUTH_BOOTSTRAP_ADMINS（Email，逗號分隔）指定。
// Google 已驗證過 Email 與（使用者自己開的）兩步驟驗證，所以我們不再另外要驗證碼。
// 設定：ADMIN_GOOGLE_CLIENT_ID（公開）、ADMIN_GOOGLE_CLIENT_SECRET（Secret Manager）；登入流程暫存用 AUTH_SECRET 簽章。
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { pool, tx } from "../db";
import { newSessionToken, tokenHash } from "./crypto";
import { AuthError, SESSION_HOURS } from "./server";

export const GOOGLE_STATE_COOKIE = "pd_admin_oauth";

const clientId = () => process.env.ADMIN_GOOGLE_CLIENT_ID?.trim() || "";
const clientSecret = () => process.env.ADMIN_GOOGLE_CLIENT_SECRET?.trim() || "";
export const googleConfigured = () => !!clientId() && !!clientSecret();

function secret(): string {
  const s = process.env.AUTH_SECRET ?? "";
  if (s.length < 32) throw new AuthError("系統尚未設定登入金鑰（AUTH_SECRET）。", 503, "not_configured");
  return s;
}
const sign = (body: string) => createHmac("sha256", secret()).update(`admin-oauth:${body}`).digest("base64url");

export interface GoogleState { state: string; nonce: string; next: string | null; exp: number }

export function newGoogleState(next: string | null): { cookie: string; state: GoogleState } {
  const st: GoogleState = { state: randomBytes(16).toString("hex"), nonce: randomBytes(16).toString("hex"), next, exp: Date.now() + 10 * 60_000 };
  const body = Buffer.from(JSON.stringify(st)).toString("base64url");
  return { cookie: `${body}.${sign(body)}`, state: st };
}

export function readGoogleState(v: string | undefined): GoogleState | null {
  if (!v) return null;
  const [body, sig] = v.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body)); const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as GoogleState;
    return s.exp > Date.now() ? s : null;
  } catch { return null; }
}

export function googleAuthorizeUrl(st: GoogleState, redirectUri: string): string {
  const q = new URLSearchParams({
    response_type: "code", client_id: clientId(), redirect_uri: redirectUri, scope: "openid email profile",
    state: st.state, nonce: st.nonce, prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export interface GoogleProfile { sub: string; email: string; name?: string }

/** 用授權碼換 ID token（直接向 Google HTTPS 取得），檢查 iss、aud、exp、nonce、email_verified */
export async function googleExchange(st: GoogleState, code: string, redirectUri: string, fetchImpl: typeof fetch = fetch): Promise<GoogleProfile> {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId(), client_secret: clientSecret() }),
  });
  if (!res.ok) throw new Error(`google token ${res.status}`);
  const idToken = ((await res.json()) as { id_token?: string }).id_token;
  if (!idToken) throw new Error("google token: no id_token");
  return parseIdToken(idToken, st.nonce);
}

export function parseIdToken(idToken: string, nonce: string, now = Date.now()): GoogleProfile {
  const p = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>;
  if (!["accounts.google.com", "https://accounts.google.com"].includes(String(p.iss))) throw new Error("google iss");
  if (p.aud !== clientId()) throw new Error("google aud");
  if (Number(p.exp) * 1000 < now) throw new Error("google exp");
  if (p.nonce !== nonce) throw new Error("google nonce");
  if (p.email_verified !== true || typeof p.email !== "string") throw new AuthError("這個 Google 帳號的 Email 尚未驗證。", 403, "email_unverified");
  return { sub: String(p.sub), email: p.email.trim().toLowerCase(), name: typeof p.name === "string" ? p.name : undefined };
}

const bootstrapAdmins = () => (process.env.AUTH_BOOTSTRAP_ADMINS ?? "").split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);

/**
 * Google 驗證通過後：找已開通的帳號 → 建立 12 小時工作階段。
 * 第一次登入會記下 Google 帳號 ID；之後必須是同一個 Google 帳號。
 */
export async function loginWithGoogle(p: GoogleProfile, meta: { ip?: string; userAgent?: string }): Promise<{ token: string; userId: string }> {
  return tx(async (c) => {
    let u = (await c.query("SELECT id, status, google_sub FROM users WHERE email = $1 FOR UPDATE", [p.email])).rows[0];
    if (!u && bootstrapAdmins().includes(p.email)) {
      const hq = (await c.query("SELECT id FROM organizations WHERE org_type = 'hq' ORDER BY created_at LIMIT 1")).rows[0];
      if (!hq) throw new AuthError("資料庫沒有總部組織。", 500, "no_hq");
      u = (await c.query(
        "INSERT INTO users (email, display_name, status, invited_at) VALUES ($1, $2, 'active', now()) RETURNING id, status, google_sub",
        [p.email, p.name?.slice(0, 40) || p.email.split("@")[0]])).rows[0];
      await c.query("INSERT INTO user_role_bindings (user_id, org_id, role_code) VALUES ($1, $2, 'hq_admin')", [u.id, hq.id]);
    }
    if (!u) throw new AuthError(`${p.email} 還沒有開通後台帳號，請聯絡管理員到「帳號權限」新增。`, 403, "not_invited");
    if (u.status === "disabled" || u.status === "locked") throw new AuthError("這個帳號已停用，請聯絡管理員。", 403, "disabled");
    if (u.google_sub && u.google_sub !== p.sub) throw new AuthError("這個 Email 已綁定另一個 Google 帳號，請聯絡管理員重設。", 403, "sub_mismatch");
    const hasRole = (await c.query("SELECT 1 FROM user_role_bindings WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1", [u.id])).rowCount;
    if (!hasRole) throw new AuthError("這個帳號還沒有指派角色，請聯絡管理員。", 403, "no_role");
    await c.query(
      `UPDATE users SET google_sub = $2, status = 'active', last_login_at = now(), failed_login_count = 0, locked_until = NULL, updated_at = now()
        WHERE id = $1`, [u.id, p.sub]);
    const token = newSessionToken();
    await c.query(
      `INSERT INTO user_sessions (user_id, token_hash, ip_address, user_agent, mfa_verified, expires_at)
       VALUES ($1, $2, $3, $4, true, now() + make_interval(hours => $5))`,
      [u.id, tokenHash(token), /^[0-9a-fA-F:.]{3,45}$/.test(meta.ip ?? "") ? meta.ip : null, meta.userAgent?.slice(0, 300) ?? null, SESSION_HOURS]);
    await c.query(
      `INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, after_value)
       VALUES ('user', $1, 'auth.login_google', 'user', $1, $2)`, [u.id, JSON.stringify({ email: p.email })]);
    return { token, userId: u.id };
  });
}
