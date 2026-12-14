"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Icon } from "./Icon";

// 個人帳號模式（accounts=true）：第 1 步帳號密碼 → 第 2 步兩步驟驗證碼。帳密只用 POST 送出，不放網址。
// 沒啟用時（測試站、共用門禁）：示範版，按登入直接進後台。
export function LoginForm({ accounts = false }: { accounts?: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<"password" | "mfa">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const nextPath = () => {
    const n = params.get("next") ?? "";
    return n.startsWith("/") && !n.startsWith("//") ? n : "/console";
  };

  async function post(url: string, body: unknown) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    return { ok: res.ok, ...j };
  }

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!accounts) { router.push("/console"); return; }
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try {
      if (step === "password") {
        const r = await post("/api/auth/login", { email: f.get("email"), password: f.get("password") });
        if (r.ok) setStep("mfa"); else setError(r.message ?? "登入失敗，請稍後再試。");
      } else {
        const r = await post("/api/auth/mfa", { code: String(f.get("code") ?? "").replace(/\s/g, "") });
        if (r.ok) { router.replace(nextPath()); router.refresh(); return; }
        if (r.error === "session_expired") setStep("password");
        setError(r.message ?? "驗證失敗，請稍後再試。");
      }
    } catch { setError("網路連線有問題，請稍後再試。"); }
    setBusy(false);
  };

  return (
    <form onSubmit={onSubmit} style={{ width: "100%", maxWidth: 400, display: "flex", flexDirection: "column", gap: 22 }}>
      <div>
        <h2 className="pd-serif" style={{ margin: 0, fontSize: 30 }}>{step === "mfa" ? "兩步驟驗證" : "登入營運後台"}</h2>
        <p style={{ margin: "10px 0 0", color: "var(--pd-muted)" }}>
          {step === "mfa" ? "請打開手機上的驗證 App（Google Authenticator 等），輸入 ParkDodo 目前顯示的 6 位數字。"
            : "總部、自營商與加盟主皆由此登入，系統會依帳號帶入可管理的場站。"}
        </p>
      </div>
      {step === "password" ? (
        <>
          <div className="pd-field">
            <label htmlFor="acc">帳號（電子郵件）</label>
            <input id="acc" name="email" className="pd-input" type="email" autoComplete="username" placeholder="name@company.com" required={accounts} />
          </div>
          <div className="pd-field">
            <label htmlFor="pwd">密碼</label>
            <input id="pwd" name="password" className="pd-input" type="password" autoComplete="current-password" required={accounts} />
          </div>
        </>
      ) : (
        <div className="pd-field">
          <label htmlFor="code">驗證碼</label>
          <input id="code" name="code" className="pd-input pd-mono" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus style={{ fontSize: 22, letterSpacing: 6 }} />
        </div>
      )}
      {error && <p role="alert" style={{ margin: 0, color: "var(--pd-danger, #B42318)" }}>{error}</p>}
      <button type="submit" className="pd-btn pd-btn--primary pd-btn--lg" disabled={busy}>{busy ? "處理中…" : step === "mfa" ? "驗證並登入" : "登入"}</button>
      {step === "mfa" && (
        <button type="button" className="pd-btn" onClick={() => { setStep("password"); setError(""); }}>返回重新輸入帳密</button>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderRadius: 12, background: "#EEF5F3", fontSize: 14, color: "var(--pd-accent-hover)" }}>
        <Icon name="lock" />
        {accounts ? "每次登入都需要兩步驟驗證；忘記密碼或換手機請聯絡總部管理員。" : "登入後需完成雙重驗證（MFA），遠端開閘與財務功能必須驗證。"}
      </div>
      {!accounts && <p className="pd-label" style={{ margin: 0 }}>示範版本：不驗證帳密，按登入即進入後台。</p>}
    </form>
  );
}
