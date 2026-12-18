// 入場照片上傳後，自動產生「車牌＋車頭」照，給繳費頁認車用（用相機回報的車牌位置裁；舊版工控機沒有位置時，等車牌特寫到齊再比對）。
import { createHash } from "node:crypto";
import type { Db } from "./service";
import { makeFrontCrop } from "./frontCrop";
import { readImage, saveImage } from "./storage";

export async function buildFrontImage(db: Db, siteCode: string, eventUid: string): Promise<boolean> {
  const rows = (await db.query("SELECT kind, storage_path FROM event_images WHERE event_uid = $1", [eventUid])).rows as { kind: string; storage_path: string }[];
  const path = (k: string) => rows.find((r) => r.kind === k)?.storage_path;
  if (path("front") || !path("full")) return false;
  // 相機回報的車牌位置（新版工控機才有）；沒有就要等車牌特寫到齊，用比對找位置
  const rect = (await db.query("SELECT payload->'plateRect' AS r FROM device_events WHERE event_uid = $1", [eventUid])).rows[0]?.r ?? null;
  if (!rect && !path("plate")) return false;
  const [full, plate] = await Promise.all([readImage(path("full")!), path("plate") ? readImage(path("plate")!) : Promise.resolve(null)]);
  if (!full) return false;
  const front = await makeFrontCrop(full, plate, rect);
  if (!front) return false;
  const name = `${siteCode}/${new Date().toISOString().slice(0, 10)}/${eventUid}-front.jpg`;
  const stored = await saveImage(name, front);
  await db.query(
    `INSERT INTO event_images (event_uid, kind, storage_path, bytes, sha256) VALUES ($1, 'front', $2, $3, $4)
     ON CONFLICT (event_uid, kind) DO NOTHING`, [eventUid, stored, front.length, createHash("sha256").update(front).digest("hex")]);
  return true;
}
