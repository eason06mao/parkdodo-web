import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { readImage } from "@/lib/edge/storage";
import { PHOTO_KINDS, photoPath, type PhotoKind, type PhotoSide } from "@/lib/sessionPhotos";

// GET /api/sessions/photo?s=<停車紀錄 id>&side=entry|exit&kind=full|plate|front
// 後台專用（不在公開路徑清單，走後台門禁）；只給登入者站點的紀錄。
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const side = q.get("side") as PhotoSide; const kind = q.get("kind") as PhotoKind;
  if (!dbConfigured() || (side !== "entry" && side !== "exit") || !PHOTO_KINDS.includes(kind)) return new NextResponse(null, { status: 404 });
  const codes = (await getSiteRecords(await getCurrentUser())).map((s) => s.code);
  const path = await photoPath(codes, q.get("s") ?? "", side, kind);
  const img = path ? await readImage(path).catch(() => null) : null;
  if (!img) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(img), {
    headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}
