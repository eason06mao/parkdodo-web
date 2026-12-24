// 後台「帳號權限」（真實資料，AUTH_ACCOUNTS=on 時使用）：開通 Email、指派角色與站點、停用／恢復、重設 Google 綁定。
// 規則：只有「總部管理員」能管理帳號；不能改自己；至少要留一位可登入的總部管理員。
// 資料庫觸發器 check_role_binding 也會再檢查一次（授權者權限必須涵蓋被指派的角色）。
import type { PoolClient } from "pg";
import { pool, tx } from "../db";
import { AuthError } from "./server";

/** 業主 12/24 定的 4 種角色（對應系統角色代碼） */
export const STAFF_ROLES = [
  { code: "hq_admin", name: "總部管理員", desc: "全部功能，包括帳號、費率、退款", siteScoped: false },
  { code: "hq_ops", name: "營運主管", desc: "監控、遠端開閘、補登、例外處理（不能改費率、管帳號）", siteScoped: true },
  { code: "hq_support", name: "現場值班", desc: "指定站的即時監控、遠端開閘、進出紀錄", siteScoped: true },
  { code: "hq_finance", name: "財務", desc: "營收報表、電子發票、對帳、退款（不能開閘）", siteScoped: false },
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number]["code"];
export const staffRoleName = (code: string) => STAFF_ROLES.find((r) => r.code === code)?.name ?? code;

export interface StaffAccount {
  id: string; name: string; email: string; status: "invited" | "active" | "locked" | "disabled";
  role: string | null; siteCode: string | null; siteName: string | null;
  googleLinked: boolean; lastLoginAt: string | null; invitedAt: string | null; invitedBy: string | null;
}

export async function listStaffAccounts(): Promise<StaffAccount[]> {
  const rows = (await pool().query(
    `SELECT u.id, u.display_name, u.email, u.status, u.google_sub IS NOT NULL AS linked, u.last_login_at, u.invited_at,
            ib.display_name AS invited_by, b.role_code, s.code AS site_code, s.name AS site_name
       FROM users u
       LEFT JOIN LATERAL (SELECT role_code, site_id FROM user_role_bindings
                           WHERE user_id = u.id AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1) b ON true
       LEFT JOIN sites s ON s.id = b.site_id
       LEFT JOIN users ib ON ib.id = u.invited_by
      ORDER BY (u.status = 'disabled'), u.created_at`)).rows;
  return rows.map((r) => ({
    id: r.id, name: r.display_name, email: r.email, status: r.status, role: r.role_code, siteCode: r.site_code, siteName: r.site_name,
    googleLinked: r.linked, lastLoginAt: r.last_login_at?.toISOString?.() ?? null, invitedAt: r.invited_at?.toISOString?.() ?? null,
    invitedBy: r.invited_by,
  }));
}

/** 可指派的站點（總部自營的站） */
export async function staffSites(): Promise<{ code: string; name: string }[]> {
  return (await pool().query(
    "SELECT code, name FROM sites WHERE org_id = (SELECT id FROM organizations WHERE org_type = 'hq' ORDER BY created_at LIMIT 1) AND status IN ('trial','active') ORDER BY code")).rows;
}

const normEmail = (e: string) => e.trim().toLowerCase();

async function assertManager(c: PoolClient, granterId: string) {
  const ok = (await c.query(
    `SELECT 1 FROM user_role_bindings b JOIN users u ON u.id = b.user_id
      WHERE b.user_id = $1 AND b.revoked_at IS NULL AND b.role_code = 'hq_admin' AND u.status = 'active'`, [granterId])).rowCount;
  if (!ok) throw new AuthError("只有總部管理員可以管理帳號。", 403, "forbidden");
}

async function siteIdFor(c: PoolClient, role: StaffRole, siteCode: string | null | undefined) {
  const def = STAFF_ROLES.find((r) => r.code === role);
  if (!def) throw new AuthError("角色不存在。", 422, "invalid");
  if (!siteCode) return null;
  if (!def.siteScoped) throw new AuthError(`「${def.name}」是全部站點，不能限定單一站。`, 422, "invalid");
  const s = (await c.query("SELECT id FROM sites WHERE code = $1", [siteCode])).rows[0];
  if (!s) throw new AuthError("站點不存在。", 422, "invalid");
  return s.id;
}

async function audit(c: PoolClient, actorId: string, action: string, targetId: string, after: unknown) {
  await c.query(
    `INSERT INTO audit_logs (actor_type, actor_id, actor_role, action, target_type, target_id, after_value)
     VALUES ('user', $1, 'hq_admin', $2, 'user', $3, $4)`, [actorId, action, targetId, JSON.stringify(after)]);
}

/** 開通帳號：新增（或重新開通已停用的）Email，指派角色 */
export async function inviteStaff(granterId: string, i: { name: string; email: string; role: StaffRole; siteCode?: string | null }): Promise<{ id: string; email: string }> {
  const email = normEmail(i.email ?? "");
  const name = (i.name ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError("Email 格式不正確。", 422, "invalid");
  if (!name || name.length > 40) throw new AuthError("請輸入姓名（40 字以內）。", 422, "invalid");
  return tx(async (c) => {
    await assertManager(c, granterId);
    const siteId = await siteIdFor(c, i.role, i.siteCode);
    const existing = (await c.query("SELECT id, status FROM users WHERE email = $1 FOR UPDATE", [email])).rows[0];
    let id: string;
    if (existing) {
      if (existing.id === granterId) throw new AuthError("不能修改自己的帳號。", 422, "self");
      const active = (await c.query("SELECT 1 FROM user_role_bindings WHERE user_id = $1 AND revoked_at IS NULL", [existing.id])).rowCount;
      if (active && existing.status !== "disabled") throw new AuthError("這個 Email 已經開通了；要改角色請在列表上按「修改」。", 409, "exists");
      await c.query(
        `UPDATE user_role_bindings SET revoked_at = now(), granted_by = $2 WHERE user_id = $1 AND revoked_at IS NULL`, [existing.id, granterId]);
      await c.query(
        `UPDATE users SET display_name = $2, status = CASE WHEN google_sub IS NULL THEN 'invited' ELSE 'active' END,
                invited_by = $3, invited_at = now(), updated_at = now() WHERE id = $1`, [existing.id, name, granterId]);
      id = existing.id;
    } else {
      id = (await c.query(
        "INSERT INTO users (email, display_name, status, invited_by, invited_at) VALUES ($1, $2, 'invited', $3, now()) RETURNING id",
        [email, name, granterId])).rows[0].id;
    }
    const hq = (await c.query("SELECT id FROM organizations WHERE org_type = 'hq' ORDER BY created_at LIMIT 1")).rows[0];
    await c.query("INSERT INTO user_role_bindings (user_id, org_id, role_code, site_id, granted_by) VALUES ($1, $2, $3, $4, $5)",
      [id, hq.id, i.role, siteId, granterId]);
    await audit(c, granterId, "account.invite", id, { email, role: i.role, site: i.siteCode ?? null });
    return { id, email };
  });
}

/** 至少要留一位「啟用中」的總部管理員（排除 userId） */
async function assertOtherAdmin(c: PoolClient, userId: string) {
  const n = (await c.query(
    `SELECT 1 FROM user_role_bindings b JOIN users u ON u.id = b.user_id
      WHERE b.role_code = 'hq_admin' AND b.revoked_at IS NULL AND u.status = 'active' AND u.id <> $1 LIMIT 1`, [userId])).rowCount;
  if (!n) throw new AuthError("至少要保留一位總部管理員。", 422, "last_admin");
}

export type StaffUpdate =
  | { action: "disable" } | { action: "enable" } | { action: "reset_google" }
  | { action: "role"; role: StaffRole; siteCode?: string | null };

export async function updateStaff(granterId: string, userId: string, u: StaffUpdate): Promise<void> {
  if (userId === granterId) throw new AuthError("不能修改自己的帳號。", 422, "self");
  await tx(async (c) => {
    await assertManager(c, granterId);
    const t = (await c.query("SELECT id, status, google_sub FROM users WHERE id = $1 FOR UPDATE", [userId])).rows[0];
    if (!t) throw new AuthError("帳號不存在。", 404, "not_found");
    const isAdmin = (await c.query("SELECT 1 FROM user_role_bindings WHERE user_id = $1 AND role_code = 'hq_admin' AND revoked_at IS NULL", [userId])).rowCount;
    if (u.action === "disable") {
      if (isAdmin) await assertOtherAdmin(c, userId);
      await c.query("UPDATE users SET status = 'disabled', updated_at = now() WHERE id = $1", [userId]);
      await c.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    } else if (u.action === "enable") {
      await c.query("UPDATE users SET status = CASE WHEN google_sub IS NULL THEN 'invited' ELSE 'active' END, updated_at = now() WHERE id = $1", [userId]);
    } else if (u.action === "reset_google") {
      await c.query("UPDATE users SET google_sub = NULL, status = CASE WHEN status = 'disabled' THEN status ELSE 'invited' END, updated_at = now() WHERE id = $1", [userId]);
      await c.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    } else if (u.action === "role") {
      const siteId = await siteIdFor(c, u.role, u.siteCode);
      if (isAdmin && u.role !== "hq_admin") await assertOtherAdmin(c, userId);
      await c.query("UPDATE user_role_bindings SET revoked_at = now(), granted_by = $2 WHERE user_id = $1 AND revoked_at IS NULL", [userId, granterId]);
      const hq = (await c.query("SELECT id FROM organizations WHERE org_type = 'hq' ORDER BY created_at LIMIT 1")).rows[0];
      await c.query("INSERT INTO user_role_bindings (user_id, org_id, role_code, site_id, granted_by) VALUES ($1, $2, $3, $4, $5)",
        [userId, hq.id, u.role, siteId, granterId]);
      // 權限變了：已登入的人要重新登入才會套用
      await c.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    } else {
      throw new AuthError("不支援的操作。", 422, "invalid");
    }
    await audit(c, granterId, `account.${u.action}`, userId, u);
  });
}
