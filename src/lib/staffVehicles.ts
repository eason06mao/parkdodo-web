// 管理人員車輛名單（每站一份）：入出場自動開閘、不收費、不算車位、不列入營運統計。
import type { PoolClient } from "pg";
import { pool } from "./db";
import { displayPlate, normalizePlate } from "./edge/service";

type Db = Pick<PoolClient, "query">;

export interface StaffVehicle { id: string; plate: string; label: string; createdBy: string | null; createdAt: string }

export async function listStaffVehicles(siteCode: string, db: Db = pool()): Promise<StaffVehicle[]> {
  const r = await db.query(
    `SELECT v.id, v.plate_no, v.label, v.created_by, v.created_at FROM staff_vehicles v JOIN sites s ON s.id = v.site_id
      WHERE s.code = $1 ORDER BY v.created_at`, [siteCode]);
  return r.rows.map((x) => ({ id: x.id, plate: displayPlate(x.plate_no), label: x.label, createdBy: x.created_by, createdAt: new Date(x.created_at).toISOString() }));
}

/** 新增：車牌 4–8 個英數字。已在場內的同車牌臨停紀錄改成特殊通行（不收費、不算車位）。 */
export async function addStaffVehicle(db: Db, a: { siteCode: string; plate: string; label: string; actor: string }): Promise<{ ok: true } | { ok: false; message: string }> {
  const plate = normalizePlate(a.plate);
  if (!/^[A-Z0-9]{4,8}$/.test(plate)) return { ok: false, message: "車牌格式不正確（例如 ABC-1234）。" };
  const site = (await db.query("SELECT id FROM sites WHERE code = $1", [a.siteCode])).rows[0];
  if (!site) return { ok: false, message: "找不到站點。" };
  const r = await db.query(
    "INSERT INTO staff_vehicles (site_id, plate_no, label, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT (site_id, plate_no) DO NOTHING",
    [site.id, plate, a.label.trim().slice(0, 40), a.actor]);
  if (!r.rowCount) return { ok: false, message: "這台車已經在名單上。" };
  await db.query(
    `UPDATE parking_sessions SET session_type = 'exempt', updated_at = now()
      WHERE site_id = $1 AND plate_no = $2 AND session_type = 'transient' AND status IN ('open','paid','exiting','exception') AND total_charged = 0`,
    [site.id, plate]);
  await db.query("UPDATE edge_gateways SET config_version = config_version + 1 WHERE site_id = $1 AND status <> 'retired'", [site.id]);
  await db.query(
    `INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, after_value) VALUES ('user', $1, 'staff_vehicle.add', 'site', $2, $3)`,
    [a.actor, site.id, JSON.stringify({ plate, label: a.label })]);
  return { ok: true };
}

export async function removeStaffVehicle(db: Db, a: { siteCode: string; id: string; actor: string }): Promise<boolean> {
  const r = await db.query(
    `DELETE FROM staff_vehicles v USING sites s WHERE v.site_id = s.id AND s.code = $1 AND v.id = $2 RETURNING v.site_id, v.plate_no`,
    [a.siteCode, a.id]);
  if (!r.rowCount) return false;
  const { site_id, plate_no } = r.rows[0];
  await db.query("UPDATE edge_gateways SET config_version = config_version + 1 WHERE site_id = $1 AND status <> 'retired'", [site_id]);
  await db.query(
    `INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, before_value) VALUES ('user', $1, 'staff_vehicle.remove', 'site', $2, $3)`,
    [a.actor, site_id, JSON.stringify({ plate: plate_no })]);
  return true;
}
