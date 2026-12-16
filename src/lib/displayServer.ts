import type { PoolClient } from "pg";
import { DEFAULT_DISPLAY, mergeTexts, type DisplaySettings } from "./display";

type Db = Pick<PoolClient, "query">;

// 沒有雲端資料庫（本機示範）時，存在記憶體
const mock = new Map<string, DisplaySettings>();

export interface SiteDisplay extends DisplaySettings { updatedAt: string | null; updatedBy: string | null }

const hhmm = (t: unknown) => (typeof t === "string" ? t.slice(0, 5) : String(t));

export async function loadDisplay(db: Db | null, siteCode: string): Promise<SiteDisplay> {
  if (!db) {
    const m = mock.get(siteCode);
    return { ...(m ?? { ...DEFAULT_DISPLAY, texts: mergeTexts(null) }), updatedAt: null, updatedBy: null };
  }
  const r = (await db.query(
    `SELECT d.texts, d.monthly_reserve, d.reserve_from::text AS reserve_from, d.reserve_until::text AS reserve_until, d.full_blocks_entry, d.updated_at,
            u.display_name AS by_name
       FROM sites s LEFT JOIN site_display_settings d ON d.site_id = s.id LEFT JOIN users u ON u.id = d.updated_by
      WHERE s.code = $1`, [siteCode])).rows[0];
  if (!r || r.updated_at == null) return { ...DEFAULT_DISPLAY, texts: mergeTexts(null), updatedAt: null, updatedBy: null };
  return {
    texts: mergeTexts(r.texts), monthlyReserve: Number(r.monthly_reserve), reserveFrom: hhmm(r.reserve_from), reserveUntil: hhmm(r.reserve_until),
    fullBlocksEntry: r.full_blocks_entry, updatedAt: new Date(r.updated_at).toISOString(), updatedBy: r.by_name ?? null,
  };
}

/** 儲存並讓該站工控機重新下載設定 */
export async function saveDisplay(c: Db | null, siteCode: string, s: DisplaySettings, actorEmail: string, totalSpaces?: number): Promise<boolean> {
  if (!c) { mock.set(siteCode, s); return true; }
  const site = (await c.query("SELECT id FROM sites WHERE code = $1", [siteCode])).rows[0];
  if (!site) return false;
  if (totalSpaces !== undefined) await c.query("UPDATE sites SET total_spaces = $2, updated_at = now() WHERE id = $1", [site.id, totalSpaces]);
  const u = (await c.query("SELECT id FROM users WHERE email = $1", [actorEmail])).rows[0];
  await c.query(
    `INSERT INTO site_display_settings (site_id, texts, monthly_reserve, reserve_from, reserve_until, full_blocks_entry, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (site_id) DO UPDATE SET texts = EXCLUDED.texts, monthly_reserve = EXCLUDED.monthly_reserve, reserve_from = EXCLUDED.reserve_from,
       reserve_until = EXCLUDED.reserve_until, full_blocks_entry = EXCLUDED.full_blocks_entry, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [site.id, JSON.stringify(s.texts), s.monthlyReserve, s.reserveFrom, s.reserveUntil, s.fullBlocksEntry, u?.id ?? null]);
  await c.query("UPDATE edge_gateways SET config_version = config_version + 1 WHERE site_id = $1 AND status <> 'retired'", [site.id]);
  return true;
}

/** 工控機設定檔裡的 display 區塊 */
export async function edgeDisplayConfig(db: Db, siteCode: string, totalSpaces: number) {
  const d = await loadDisplay(db, siteCode);
  return {
    totalSpaces, monthlyReserve: d.monthlyReserve, reserveFrom: d.reserveFrom, reserveUntil: d.reserveUntil,
    fullBlocksEntry: d.fullBlocksEntry, texts: d.texts,
  };
}
