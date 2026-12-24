// 後台「用 Google 登入」第 2 步：Google 導回 → 驗證 → 已開通的帳號才建立登入
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { accountsMode, AuthError, SESSION_HOURS } from "@/lib/accounts/server";
import { GOOGLE_STATE_COOKIE, googleConfigured, googleExchange, loginWithGoogle, readGoogleState } from "@/lib/accounts/google";
import { withSession } from "@/lib/accounts/http";
import { origin } from "@/lib/memberOAuth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const base = origin(req);
  const fail = (code: string, msg?: string) => {
    const q = new URLSearchParams({ error: code, ...(msg ? { msg } : {}) });
    const r = NextResponse.redirect(`${base}/login?${q}`, 303);
    r.cookies.set(GOOGLE_STATE_COOKIE, "", { path: "/api/auth/google", maxAge: 0 });
    return r;
  };
  if (!accountsMode() || !googleConfigured()) return fail("not_configured");
  const u = new URL(req.url);
  if (u.searchParams.get("error")) return fail("cancelled");
  const st = readGoogleState((await cookies()).get(GOOGLE_STATE_COOKIE)?.value);
  const code = u.searchParams.get("code");
  if (!st || !code || u.searchParams.get("state") !== st.state) return fail("expired");
  try {
    const profile = await googleExchange(st, code, `${base}/api/auth/google/callback`);
    const { token } = await loginWithGoogle(profile, {
      ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim(), userAgent: req.headers.get("user-agent") ?? undefined,
    });
    const res = withSession(NextResponse.redirect(`${base}${st.next ?? "/console"}`, 303), req, token, SESSION_HOURS * 3600);
    res.cookies.set(GOOGLE_STATE_COOKIE, "", { path: "/api/auth/google", maxAge: 0 });
    return res;
  } catch (e) {
    if (e instanceof AuthError) return fail(e.code, e.message);
    console.error("[admin google login]", e instanceof Error ? e.message : e);
    return fail("server_error");
  }
}
