// 後台「車輛進出紀錄」的照片：入場、出場各有整張照（full）與車牌特寫（plate），入場另有車頭裁切（front）。
// 只回傳登入者看得到的站點；照片本身經 /api/sessions/photo 讀取（走後台門禁，不公開）。
import { pool } from "./db";
import { displayPlate } from "./edge/service";

/** 照片保存天數：Cloud Storage 生命週期規則同步設定 90 天自動刪除；超過的不再列出 */
export const PHOTO_RETENTION_DAYS = 90;

export type PhotoSide = "entry" | "exit";
export type PhotoKind = "full" | "plate" | "front";
export const PHOTO_KINDS: readonly PhotoKind[] = ["full", "plate", "front"];

export interface SessionDetail {
  id: string; plate: string; siteName: string; status: string;
  entryAt: string; exitAt?: string; charged: number;
  photos: { side: PhotoSide; kind: PhotoKind; capturedAt: string }[];
}

/** 停車紀錄＋照片清單；不是登入者站點的紀錄回傳 null */
export async function getSessionDetail(siteCodes: string[], id: string): Promise<SessionDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || siteCodes.length === 0) return null;
  const s = (await pool().query(
    `SELECT s.id, s.plate_no, s.status, s.entry_at, s.exit_at, s.total_charged, s.entry_event_uid, s.exit_event_uid, st.name AS site_name
       FROM parking_sessions s JOIN sites st ON st.id = s.site_id
      WHERE s.id = $1 AND st.code = ANY($2)`, [id, siteCodes])).rows[0];
  if (!s) return null;
  const imgs = (await pool().query(
    `SELECT event_uid, kind, created_at FROM event_images WHERE event_uid = ANY($1) AND created_at > now() - make_interval(days => $2) ORDER BY created_at`,
    [[s.entry_event_uid, s.exit_event_uid].filter(Boolean), PHOTO_RETENTION_DAYS])).rows as { event_uid: string; kind: PhotoKind; created_at: Date }[];
  return {
    id: s.id, plate: displayPlate(s.plate_no), siteName: s.site_name, status: s.status,
    entryAt: new Date(s.entry_at).toISOString(), exitAt: s.exit_at ? new Date(s.exit_at).toISOString() : undefined,
    charged: Number(s.total_charged),
    photos: imgs.map((i) => ({ side: i.event_uid === s.entry_event_uid ? "entry" : "exit", kind: i.kind, capturedAt: new Date(i.created_at).toISOString() })),
  };
}

/** 單張照片的存放路徑（給 /api/sessions/photo 用） */
export async function photoPath(siteCodes: string[], id: string, side: PhotoSide, kind: PhotoKind): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || siteCodes.length === 0) return null;
  const col = side === "entry" ? "s.entry_event_uid" : "s.exit_event_uid";
  const r = (await pool().query(
    `SELECT i.storage_path FROM parking_sessions s JOIN sites st ON st.id = s.site_id
       JOIN event_images i ON i.event_uid = ${col}
      WHERE s.id = $1 AND st.code = ANY($2) AND i.kind = $3 AND i.created_at > now() - make_interval(days => $4)`, [id, siteCodes, kind, PHOTO_RETENTION_DAYS])).rows[0];
  return r?.storage_path ?? null;
}
