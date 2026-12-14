"use client";

import { useState } from "react";

// 三步：填資料 → 手機掃 QR Code → 輸入驗證碼確認。密碼不會顯示在畫面或網址上。
export function SetupAdminForm() {
  const [form, setForm] = useState({ name: "", email: "", password: "", password2: "" });
  const [qr, setQr] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  async function next(e: React.FormEvent) {
    e.preventDefault(); setError("");
    if (form.password.length < 12) return setError("密碼至少 12 個字元。");
    if (form.password !== form.password2) return setError("兩次輸入的密碼不一樣。");
    setBusy(true);
    const res = await fetch(`/api/account-setup?email=${encodeURIComponent(form.email)}`, { cache: "no-store" });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(j.message ?? "無法產生驗證 QR Code。");
    setQr(j);
  }

  async function finish(e: React.FormEvent) {
    e.preventDefault(); if (!qr) return;
    setBusy(true); setError("");
    const res = await fetch("/api/account-setup", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: form.name, email: form.email, password: form.password, totpSecret: qr.secret, code: code.replace(/\s/g, "") }) });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(j.message ?? "建立失敗。");
    setDone(j.email);
  }

  if (done) return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ margin: 0 }}>✅ 已建立管理員帳號 <b>{done}</b>（總部管理員）。</p>
      <p style={{ margin: 0 }}>下一步：設定 AUTH_ACCOUNTS=on 並重新部署，之後後台改用這個帳號＋手機驗證碼登入。</p>
    </div>
  );

  const err = error && <p role="alert" style={{ margin: 0, color: "var(--pd-danger, #B42318)" }}>{error}</p>;

  if (!qr) return (
    <form onSubmit={next} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <p style={{ margin: 0, color: "var(--pd-muted)" }}>這個帳號會是「總部管理員」。之後登入需要密碼＋手機驗證 App 的 6 位數字。</p>
      <div className="pd-field"><label htmlFor="n">姓名</label>
        <input id="n" className="pd-input" required maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      <div className="pd-field"><label htmlFor="e">電子郵件（登入帳號）</label>
        <input id="e" className="pd-input" type="email" required autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
      <div className="pd-field"><label htmlFor="p">密碼（至少 12 個字元）</label>
        <input id="p" className="pd-input" type="password" required minLength={12} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
      <div className="pd-field"><label htmlFor="p2">再輸入一次密碼</label>
        <input id="p2" className="pd-input" type="password" required autoComplete="new-password" value={form.password2} onChange={(e) => setForm({ ...form, password2: e.target.value })} /></div>
      {err}
      <button className="pd-btn pd-btn--primary" disabled={busy}>下一步：設定手機驗證</button>
    </form>
  );

  return (
    <form onSubmit={finish} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <p style={{ margin: 0 }}>1. 手機安裝 Google Authenticator（或 Microsoft Authenticator）。<br />2. 在 App 按「＋」→「掃描 QR Code」，掃下面的圖。</p>
      <div style={{ width: 220, height: 220, background: "#fff", padding: 8, borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: qr.qrSvg }} />
      <details><summary>無法掃描？改用手動輸入金鑰</summary>
        <p className="pd-mono" style={{ wordBreak: "break-all" }}>{qr.secret.replace(/(.{4})/g, "$1 ").trim()}</p></details>
      <div className="pd-field"><label htmlFor="c">3. 輸入 App 上 ParkDodo 顯示的 6 位數字</label>
        <input id="c" className="pd-input pd-mono" inputMode="numeric" autoComplete="one-time-code" required maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} style={{ fontSize: 22, letterSpacing: 6 }} /></div>
      {err}
      <button className="pd-btn pd-btn--primary" disabled={busy}>確認並建立帳號</button>
    </form>
  );
}
