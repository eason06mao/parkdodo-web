// 後台「車輛進出紀錄」的照片：入場、出場各有整張照（full）與車牌特寫（plate），入場另有車頭裁切（front）。
// 出場照片掛在出口的「讀到車牌」事件上，不在結束停車紀錄的那筆事件（柵欄打開、雷達通過、人工出場都沒有照片），
// 所以要另外找回那筆讀牌，見 exitPhotoUidSql。
// 只回傳登入者看得到的站點；照片本身經 /api/sessions/photo 讀取（走後台門禁，不公開）。
import type { Pool, PoolClient } from "pg";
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

/** 出場前幾分鐘內的出口讀牌，視為這次出場的照片（車主可能在出口掃碼付款才走） */
export const EXIT_PHOTO_WINDOW_MIN = 30;

/**
 * SQL：停車紀錄 s 的出場照片所屬事件。
 * 結束紀錄的事件本身有照片就用它；否則找同站、同車牌、出場前 30 分鐘內最後一筆有照片的出口讀牌。
 * 「剛進場就被出口相機看到」（南屯進出共用車道，場內迴轉）不是出場，排除。
 */
export const exitPhotoUidSql = (s: string) => `COALESCE(
  (SELECT i.event_uid FROM event_images i WHERE i.event_uid = ${s}.exit_event_uid LIMIT 1),
  (SELECT e.event_uid FROM device_events e JOIN lanes l ON l.id = e.lane_id
    WHERE ${s}.exit_at IS NOT NULL AND e.site_id = ${s}.site_id AND e.event_type = 'plate_read' AND l.direction = 'exit'
      AND e.occurred_at BETWEEN GREATEST(${s}.entry_at, ${s}.exit_at - interval '${EXIT_PHOTO_WINDOW_MIN} minutes') AND ${s}.exit_at + interval '1 minute'
      AND e.payload->>'plate' = ${s}.plate_no
      AND e.payload #>> '{result,decision,reason}' IS DISTINCT FROM 'just_entered'
      AND EXISTS (SELECT 1 FROM event_images i WHERE i.event_uid = e.event_uid)
    ORDER BY e.occurred_at DESC LIMIT 1))`;

/** 停車紀錄＋照片清單；不是登入者站點的紀錄回傳 null */
export async function getSessionDetail(siteCodes: string[], id: string, db: Pool | PoolClient = pool()): Promise<SessionDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || siteCodes.length === 0) return null;
  const s = (await db.query(
    `SELECT s.id, s.plate_no, s.status, s.entry_at, s.exit_at, s.total_charged, s.entry_event_uid, ${exitPhotoUidSql("s")} AS exit_photo_uid, st.name AS site_name
       FROM parking_sessions s JOIN sites st ON st.id = s.site_id
      WHERE s.id = $1 AND st.code = ANY($2)`, [id, siteCodes])).rows[0];
  if (!s) return null;
  const imgs = (await db.query(
    `SELECT event_uid, kind, created_at FROM event_images WHERE event_uid = ANY($1) AND created_at > now() - make_interval(days => $2) ORDER BY created_at`,
    [[s.entry_event_uid, s.exit_photo_uid].filter(Boolean), PHOTO_RETENTION_DAYS])).rows as { event_uid: string; kind: PhotoKind; created_at: Date }[];
  return {
    id: s.id, plate: displayPlate(s.plate_no), siteName: s.site_name, status: s.status,
    entryAt: new Date(s.entry_at).toISOString(), exitAt: s.exit_at ? new Date(s.exit_at).toISOString() : undefined,
    charged: Number(s.total_charged),
    photos: imgs.map((i) => ({ side: i.event_uid === s.entry_event_uid ? "entry" : "exit", kind: i.kind, capturedAt: new Date(i.created_at).toISOString() })),
  };
}

/** 單張照片的存放路徑（給 /api/sessions/photo 用） */
export async function photoPath(siteCodes: string[], id: string, side: PhotoSide, kind: PhotoKind, db: Pool | PoolClient = pool()): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || siteCodes.length === 0) return null;
  const col = side === "entry" ? "s.entry_event_uid" : exitPhotoUidSql("s");
  const r = (await db.query(
    `SELECT i.storage_path FROM parking_sessions s JOIN sites st ON st.id = s.site_id
       JOIN event_images i ON i.event_uid = ${col}
      WHERE s.id = $1 AND st.code = ANY($2) AND i.kind = $3 AND i.created_at > now() - make_interval(days => $4)`, [id, siteCodes, kind, PHOTO_RETENTION_DAYS])).rows[0];
  return r?.storage_path ?? null;
}
