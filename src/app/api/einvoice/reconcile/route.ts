import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { dbConfigured, pool } from "@/lib/db";
import { can } from "@/lib/permissions";
import { getSiteRecords } from "@/lib/data";
import { loadTappayConfig } from "@/lib/payments/tappay/client";
import { reconcileOnce } from "@/lib/payments/reconcile";

// POST /api/einvoice/reconcile：後台「立即對帳」（不受每天一次限制；結果不寄信、直接回傳）
export async function POST() {
  const user = await getCurrentUser();
  const sites = await getSiteRecords(user);
  if (!sites.some((s) => can(user, "refund.approve", { orgId: s.orgId, siteId: s.id }))) return NextResponse.json({ message: "沒有權限" }, { status: 403 });
  if (!dbConfigured()) return NextResponse.json({ message: "示範模式不能對帳" }, { status: 503 });
  const cfg = loadTappayConfig();
  if (!cfg) return NextResponse.json({ message: "尚未設定 TapPay" }, { status: 503 });
  try {
    const r = await reconcileOnce(cfg);
    await pool().query(
      `INSERT INTO reconcile_runs (run_date, ok, summary) VALUES ((now() AT TIME ZONE 'Asia/Taipei')::date, true, $1)
       ON CONFLICT (run_date) DO UPDATE SET ok = true, summary = $1, ran_at = now()`, [JSON.stringify(r)]);
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ message: `對帳失敗：${(e as Error).message}` }, { status: 502 });
  }
}
