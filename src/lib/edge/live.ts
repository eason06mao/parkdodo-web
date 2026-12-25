// 後台「即時影像」近即時快照（不是連續影片）：
//   1. 後台即時監控頁每 2 秒讀一次 GET /api/lanes/:id/live → 把 lanes.live_view_until 延到 20 秒後，回傳最新一張快照
//   2. 工控機每 2 秒取指令（GET /api/edge/v1/commands）時，回應多一個 liveLanes（有人在看的車道代碼）
//   3. 工控機對這些車道拍一張，POST /api/edge/v1/live?laneCode=… 上傳（只留最新一張）
// 沒人在看就不傳，平常不耗網路；相機不用開放到外網。
import type { PoolClient } from "pg";
import { pool } from "../db";
import type { Gateway } from "./service";

type Db = Pick<PoolClient, "query">;

export const LIVE_HOLD_SECONDS = 20;        // 後台停止讀取後，工控機最多再傳 20 秒
export const LIVE_STALE_SECONDS = 15;       // 快照超過 15 秒就視為「沒有即時畫面」
export const LIVE_MAX_BYTES = 1_500_000;    // 單張上限（540P JPEG 約 50–150KB）

/** 工控機：目前有人在看的車道代碼（含場內監視器 CAM-n） */
export async function liveLaneCodes(db: Db, gw: Gateway): Promise<string[]> {
  const r = await db.query(
    `SELECT code FROM lanes WHERE site_id = $1 AND live_view_until > now()
     UNION ALL SELECT code FROM site_cameras WHERE site_id = $1 AND live_view_until > now() ORDER BY code`, [gw.siteId]);
  return r.rows.map((x) => x.code as string);
}

export const CAMERA_CODE = /^CAM-[0-9]{1,2}$/;

/** 工控機心跳回報它設定好的場內監視器：自動建立／更新名稱 */
export async function reportCameras(db: Db, gw: Gateway, cams: unknown): Promise<void> {
  if (!Array.isArray(cams)) return;
  for (const c of cams.slice(0, 16)) {
    const code = typeof c?.code === "string" ? c.code.trim().toUpperCase() : "";
    if (!CAMERA_CODE.test(code)) continue;
    const name = typeof c?.name === "string" ? c.name.trim().slice(0, 20) : "";
    await db.query(
      `INSERT INTO site_cameras (site_id, code, name) VALUES ($1, $2, $3)
       ON CONFLICT (site_id, code) DO UPDATE SET name = EXCLUDED.name, last_reported_at = now()`, [gw.siteId, code, name]);
  }
}

/** 工控機上傳快照；只接受「正在被觀看」的車道（避免舊版或異常工控機一直灌資料） */
export async function saveSnapshot(db: Db, gw: Gateway, laneCode: string, jpeg: Buffer, capturedAt: Date): Promise<"ok" | "not_found" | "not_watching"> {
  const lane = (await db.query(
    "SELECT id, live_view_until > now() - interval '5 seconds' AS watching FROM lanes WHERE site_id = $1 AND code = $2", [gw.siteId, laneCode])).rows[0];
  if (!lane) {
    const cam = (await db.query(
      "SELECT id, live_view_until > now() - interval '5 seconds' AS watching FROM site_cameras WHERE site_id = $1 AND code = $2", [gw.siteId, laneCode])).rows[0];
    if (!cam) return "not_found";
    if (!cam.watching) return "not_watching";
    await db.query(
      `INSERT INTO camera_snapshots (camera_id, jpeg, captured_at, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (camera_id) DO UPDATE SET jpeg = EXCLUDED.jpeg, captured_at = EXCLUDED.captured_at, updated_at = now()`,
      [cam.id, jpeg, capturedAt]);
    return "ok";
  }
  if (!lane.watching) return "not_watching";
  await db.query(
    `INSERT INTO lane_snapshots (lane_id, jpeg, captured_at, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (lane_id) DO UPDATE SET jpeg = EXCLUDED.jpeg, captured_at = EXCLUDED.captured_at, updated_at = now()`,
    [lane.id, jpeg, capturedAt]);
  return "ok";
}

/** 後台：要求即時畫面並取最新快照（null＝還沒有或已過期） */
export async function watchLane(laneId: string, db: Db = pool()): Promise<{ jpeg: Buffer; capturedAt: Date } | null> {
  await db.query(
    "UPDATE lanes SET live_view_until = GREATEST(COALESCE(live_view_until, now()), now() + make_interval(secs => $2)) WHERE id = $1",
    [laneId, LIVE_HOLD_SECONDS]);
  const r = (await db.query(
    `SELECT jpeg, captured_at FROM lane_snapshots WHERE lane_id = $1 AND updated_at > now() - make_interval(secs => $2)`,
    [laneId, LIVE_STALE_SECONDS])).rows[0];
  return r ? { jpeg: r.jpeg as Buffer, capturedAt: new Date(r.captured_at) } : null;
}

/** 後台權限檢查用：車道所屬站點代碼 */
export async function laneSiteCode(laneId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(laneId)) return null;
  const r = (await pool().query("SELECT s.code FROM lanes l JOIN sites s ON s.id = l.site_id WHERE l.id = $1", [laneId])).rows[0];
  return r?.code ?? null;
}

/** 後台：要求場內監視器畫面並取最新一張 */
export async function watchCamera(cameraId: string, db: Db = pool()): Promise<{ jpeg: Buffer; capturedAt: Date } | null> {
  await db.query(
    "UPDATE site_cameras SET live_view_until = GREATEST(COALESCE(live_view_until, now()), now() + make_interval(secs => $2)) WHERE id = $1",
    [cameraId, LIVE_HOLD_SECONDS]);
  const r = (await db.query(
    `SELECT jpeg, captured_at FROM camera_snapshots WHERE camera_id = $1 AND updated_at > now() - make_interval(secs => $2)`,
    [cameraId, LIVE_STALE_SECONDS])).rows[0];
  return r ? { jpeg: r.jpeg as Buffer, capturedAt: new Date(r.captured_at) } : null;
}

export async function cameraSiteCode(cameraId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(cameraId)) return null;
  const r = (await pool().query("SELECT s.code FROM site_cameras c JOIN sites s ON s.id = c.site_id WHERE c.id = $1", [cameraId])).rows[0];
  return r?.code ?? null;
}

export interface SiteCamera { id: string; siteCode: string; siteName: string; code: string; name: string }

/** 後台即時監控：最近 1 天有工控機回報的場內監視器 */
export async function listSiteCameras(db: Db = pool()): Promise<SiteCamera[]> {
  const r = await db.query(
    `SELECT c.id, s.code AS site_code, s.name AS site_name, c.code, c.name FROM site_cameras c JOIN sites s ON s.id = c.site_id
      WHERE c.last_reported_at > now() - interval '1 day' ORDER BY s.code, c.code`);
  return r.rows.map((x) => ({ id: x.id, siteCode: x.site_code, siteName: x.site_name, code: x.code, name: x.name }));
}
