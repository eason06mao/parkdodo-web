import { NextResponse } from "next/server";
import { dbConfigured, tx } from "@/lib/db";
import { jsonError } from "@/lib/edge/http";
import { LIVE_MAX_BYTES, saveSnapshot } from "@/lib/edge/live";
import { authenticate } from "@/lib/edge/service";

// POST /api/edge/v1/live?laneCode=IN-1&at=<ISO>（body：image/jpeg）：工控機上傳即時影像快照，只留最新一張。
export async function POST(req: Request) {
  if (!dbConfigured()) return jsonError("db_not_configured", "雲端資料庫尚未設定。", 503);
  const q = new URL(req.url).searchParams;
  const laneCode = q.get("laneCode") ?? "";
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(laneCode)) return jsonError("invalid_lane", "車道代碼不正確。", 400);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > LIVE_MAX_BYTES) return jsonError("too_large", "快照太大。", 413);
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length < 100 || buf.length > LIVE_MAX_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8) return jsonError("invalid_image", "不是 JPEG 圖片。", 400);
  const at = new Date(q.get("at") ?? "");
  const capturedAt = Number.isNaN(at.getTime()) || Math.abs(at.getTime() - Date.now()) > 10 * 60_000 ? new Date() : at;
  try {
    const r = await tx(async (c) => {
      const gw = await authenticate(c, req.headers.get("authorization"));
      return gw ? saveSnapshot(c, gw, laneCode, buf, capturedAt) : "unauthorized";
    });
    if (r === "unauthorized") return jsonError("unauthorized", "裝置金鑰無效或工控機已停用，請重新配對。", 401);
    if (r === "not_found") return jsonError("lane_not_found", "找不到這個車道。", 404);
    return NextResponse.json({ ok: r === "ok", watching: r === "ok" });
  } catch (e) {
    console.error("[edge live]", e instanceof Error ? e.message : e);
    return jsonError("server_error", "雲端處理失敗。", 500);
  }
}
