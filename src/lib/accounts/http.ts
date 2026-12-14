// 登入相關 API 共用：cookie 設定、錯誤轉成回應
import { NextResponse } from "next/server";
import { AuthError, SESSION_COOKIE } from "./server";

export const isHttps = (req: Request) =>
  (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";

export function withSession(res: NextResponse, req: Request, token: string, maxAgeSec: number) {
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure: isHttps(req), sameSite: "lax", path: "/", maxAge: maxAgeSec });
  return res;
}

export function clearSession(res: NextResponse, req: Request) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: isHttps(req), sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}

export function authErrorResponse(e: unknown, tag: string) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
  console.error(`[${tag}]`, e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "server_error", message: "系統忙碌，請稍後再試。" }, { status: 500 });
}
