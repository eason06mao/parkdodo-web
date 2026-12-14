import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authErrorResponse, clearSession, withSession } from "@/lib/accounts/http";
import { accountsMode, AuthError, SESSION_COOKIE, SESSION_HOURS, verifyMfa } from "@/lib/accounts/server";
import { allow, clientIp } from "@/lib/payments/rateLimit";

// POST { code }：第 2 步，兩步驟驗證碼。通過後登入 12 小時。
export async function POST(req: Request) {
  if (!accountsMode()) return NextResponse.json({ error: "not_enabled" }, { status: 404 });
  if (!allow(`mfa:${clientIp(req)}`, 20, 10 * 60_000)) return NextResponse.json({ error: "too_many", message: "嘗試次數太多，請稍後再試。" }, { status: 429 });
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const b = (await req.json().catch(() => null)) as { code?: string } | null;
  if (!token) return NextResponse.json({ error: "session_expired", message: "登入已逾時，請重新輸入帳號密碼。" }, { status: 401 });
  try {
    await verifyMfa(token, b?.code ?? "");
    return withSession(NextResponse.json({ ok: true }), req, token, SESSION_HOURS * 3600);
  } catch (e) {
    const res = authErrorResponse(e, "auth mfa");
    return e instanceof AuthError && e.code === "session_expired" ? clearSession(res, req) : res;
  }
}
