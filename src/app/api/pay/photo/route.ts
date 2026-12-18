import { NextResponse } from "next/server";
import sharp from "sharp";
import { dbConfigured, pool } from "@/lib/db";
import { readImage } from "@/lib/edge/storage";

// GET /api/pay/photo?s=<停車紀錄 id>：繳費頁認車用照片。
// 12/18 業主決定：用入場時相機拍的整張照片（看得到整個車頭＋車牌），縮成 720px 寬再送到手機；
// 沒有整張就用「車牌＋車頭」裁切，再沒有才用車牌特寫。
// 只給還在場內的車；停車紀錄 id 只會在車主查詢後出現在候選清單，無法猜測。
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("s") ?? "";
  if (!dbConfigured() || !/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse(null, { status: 404 });
  const r = (await pool().query(
    `SELECT i.kind, i.storage_path FROM parking_sessions s JOIN event_images i ON i.event_uid = s.entry_event_uid
     WHERE s.id = $1 AND s.status IN ('open','paid','exiting','exception') AND i.kind IN ('full','front','plate')
     ORDER BY CASE i.kind WHEN 'full' THEN 0 WHEN 'front' THEN 1 ELSE 2 END LIMIT 1`, [id])).rows[0];
  let img = r ? await readImage(r.storage_path).catch(() => null) : null;
  if (!img) return new NextResponse(null, { status: 404 });
  if (r.kind === "full") {
    img = await sharp(img).resize({ width: 720, withoutEnlargement: true }).jpeg({ quality: 75, mozjpeg: true }).toBuffer().catch(() => img);
  }
  return new NextResponse(new Uint8Array(img!), {
    headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=600", "x-content-type-options": "nosniff" },
  });
}
