// 後台「用 Google 登入」第 1 步：轉到 Google 選帳號
import { NextResponse } from "next/server";
import { accountsMode } from "@/lib/accounts/server";
import { GOOGLE_STATE_COOKIE, googleAuthorizeUrl, googleConfigured, newGoogleState } from "@/lib/accounts/google";
import { isHttps } from "@/lib/accounts/http";
import { origin, safeNext } from "@/lib/memberOAuth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const base = origin(req);
  if (!accountsMode() || !googleConfigured()) return NextResponse.redirect(`${base}/login?error=not_configured`, 303);
  const next = safeNext(new URL(req.url).searchParams.get("next"));
  const { cookie, state } = newGoogleState(next);
  const res = NextResponse.redirect(googleAuthorizeUrl(state, `${base}/api/auth/google/callback`), 303);
  res.cookies.set(GOOGLE_STATE_COOKIE, cookie, { httpOnly: true, secure: isHttps(req), sameSite: "lax", path: "/api/auth/google", maxAge: 600 });
  return res;
}
