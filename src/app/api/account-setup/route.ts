import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { authErrorResponse } from "@/lib/accounts/http";
import { newTotpSecret, otpauthUri } from "@/lib/accounts/crypto";
import { accountsMode, canSetupFirstAdmin, setupFirstAdmin } from "@/lib/accounts/server";
import { dbConfigured } from "@/lib/db";

// 建立第一個管理員帳號（只在還沒有任何可登入帳號、且個人帳號登入還沒啟用時可用）。
// 這個 API 不在公開路徑：正式站由共用門禁（ADMIN_GATE）保護，所以只有能進後台的人能建立。
//   GET ?email=…：產生新的兩步驟驗證金鑰與 QR Code（還不存）
//   POST { name, email, password, totpSecret, code }：驗證碼正確才建立
async function guard() {
  if (accountsMode()) return NextResponse.json({ error: "not_available", message: "個人帳號登入已啟用，請改用「帳號權限」新增帳號。" }, { status: 404 });
  if (!dbConfigured()) return NextResponse.json({ error: "no_db" }, { status: 503 });
  if (!(process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32)) {
    return NextResponse.json({ error: "not_configured", message: "系統尚未設定登入金鑰（AUTH_SECRET），請先執行設定腳本並重新部署。" }, { status: 503 });
  }
  if (!(await canSetupFirstAdmin())) return NextResponse.json({ error: "already_setup", message: "已經建立過管理員帳號了。" }, { status: 409 });
  return null;
}

export async function GET(req: Request) {
  const blocked = await guard();
  if (blocked) return blocked;
  const email = (new URL(req.url).searchParams.get("email") ?? "").trim().toLowerCase().slice(0, 120);
  const secret = newTotpSecret();
  const uri = otpauthUri(secret, email || "admin");
  const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return NextResponse.json({ secret, qrSvg }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const blocked = await guard();
  if (blocked) return blocked;
  const b = (await req.json().catch(() => null)) as { name?: string; email?: string; password?: string; totpSecret?: string; code?: string } | null;
  try {
    const r = await setupFirstAdmin({ name: b?.name ?? "", email: b?.email ?? "", password: b?.password ?? "", totpSecret: b?.totpSecret ?? "", code: b?.code ?? "" });
    return NextResponse.json(r, { status: 201 });
  } catch (e) { return authErrorResponse(e, "account setup"); }
}
