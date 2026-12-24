"use client";

import { useSearchParams } from "next/navigation";
import { Icon } from "./Icon";

// 後台「用 Google 登入」：只有在「帳號權限」開通過的 Email 才能進來。
const MESSAGES: Record<string, string> = {
  not_configured: "Google 登入尚未設定完成，請聯絡總部管理員。",
  cancelled: "已取消 Google 登入。",
  expired: "登入逾時，請再按一次「用 Google 帳號登入」。",
  server_error: "系統忙碌，請稍後再試。",
};

export function GoogleLoginPanel() {
  const params = useSearchParams();
  const code = params.get("error");
  const err = code ? (params.get("msg") || MESSAGES[code] || "登入失敗，請稍後再試。") : "";
  const n = params.get("next") ?? "";
  const next = n.startsWith("/") && !n.startsWith("//") ? n : "";
  const href = `/api/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <div style={{ width: "100%", maxWidth: 400, display: "flex", flexDirection: "column", gap: 22 }}>
      <div>
        <h2 className="pd-serif" style={{ margin: 0, fontSize: 30 }}>登入營運後台</h2>
        <p style={{ margin: "10px 0 0", color: "var(--pd-muted)" }}>請用管理員幫您開通的 Google 帳號（Gmail）登入。</p>
      </div>
      {err && <p role="alert" style={{ margin: 0, color: "var(--pd-danger, #B42318)", lineHeight: 1.6 }}>{err}</p>}
      <a href={href} className="pd-btn pd-btn--lg" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, background: "#fff", border: "1px solid #DADCE0", color: "#1F1F1F", textDecoration: "none", fontWeight: 600 }}>
        <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        用 Google 帳號登入
      </a>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderRadius: 12, background: "#EEF5F3", fontSize: 14, color: "var(--pd-accent-hover)", lineHeight: 1.6 }}>
        <Icon name="lock" />
        還沒有帳號、或換了 Gmail，請聯絡總部管理員到「帳號權限」開通。建議您的 Gmail 開啟 Google 兩步驟驗證。
      </div>
    </div>
  );
}
