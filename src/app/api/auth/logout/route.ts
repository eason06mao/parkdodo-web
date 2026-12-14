import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { clearSession } from "@/lib/accounts/http";
import { logout, SESSION_COOKIE } from "@/lib/accounts/server";

// POST：登出（工作階段立即失效）
export async function POST(req: Request) {
  await logout((await cookies()).get(SESSION_COOKIE)?.value).catch(() => {});
  return clearSession(NextResponse.json({ ok: true }), req);
}
