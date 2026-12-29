import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { dbConfigured, pool } from "@/lib/db";
import { checkCameraOffline } from "@/lib/alerts/cameraOffline";
import { checkInvoiceFailures } from "@/lib/alerts/invoiceFailed";
import { checkEdgeOffline } from "@/lib/alerts/edgeOffline";
import { sendAlertMail } from "@/lib/alerts/mailer";
import { issueInvoices } from "@/lib/einvoice/issuer";
import { maybeDailyReconcile } from "@/lib/payments/reconcile";

// POST /api/cron/edge-offline：Cloud Scheduler 每分鐘呼叫。Authorization: Bearer <CRON_SECRET>
// 順便檢查車牌相機斷線、重試開立失敗／待開立的電子發票（光貿）、開立失敗寄信通知，以及每天 13:30 後跑一次 TapPay 對帳（含退款→發票作廢／折讓）。
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = secret.length >= 16 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!dbConfigured()) return NextResponse.json({ error: "db_not_configured" }, { status: 503 });
  const r = await checkEdgeOffline(pool(), sendAlertMail);
  const cameras = await checkCameraOffline(pool(), sendAlertMail).catch((e) => ({ error: String(e) }));
  const invoices = await issueInvoices({ limit: 10 }).catch((e) => ({ error: String(e) }));
  const invoiceAlerts = await checkInvoiceFailures(pool(), sendAlertMail).catch((e) => ({ error: String(e) }));
  const reconcile = await maybeDailyReconcile(sendAlertMail).catch((e) => `error: ${String(e)}`);
  return NextResponse.json({ ...r, cameras, invoices, invoiceAlerts, reconcile }, { headers: { "cache-control": "no-store" } });
}
