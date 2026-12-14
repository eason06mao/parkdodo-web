import { NextResponse } from "next/server";
import { authErrorResponse, withSession } from "@/lib/accounts/http";
import { accountsMode, loginWithPassword } from "@/lib/accounts/server";
import { allow, clientIp } from "@/lib/payments/rateLimit";

// POST { email, password }：第 1 步。成功後設定「待驗證」cookie（10 分鐘），接著輸入兩步驟驗證碼。
export async function POST(req: Request) {
  if (!accountsMode()) return NextResponse.json({ error: "not_enabled", message: "個人帳號登入尚未啟用。" }, { status: 404 });
  const ip = clientIp(req);
  if (!allow(`login:${ip}`, 10, 10 * 60_000)) return NextResponse.json({ error: "too_many", message: "嘗試次數太多，請 10 分鐘後再試。" }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { email?: string; password?: string } | null;
  try {
    const { token } = await loginWithPassword(b?.email ?? "", b?.password ?? "", { ip, userAgent: req.headers.get("user-agent") ?? undefined });
    return withSession(NextResponse.json({ next: "mfa" }), req, token, 10 * 60);
  } catch (e) { return authErrorResponse(e, "auth login"); }
}
