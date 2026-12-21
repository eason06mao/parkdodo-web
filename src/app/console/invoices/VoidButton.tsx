"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** 標記「不開立」：展開原因欄位 → 確認後送出（不用瀏覽器跳窗） */
export function VoidButton({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!open) return <button type="button" className="pd-btn" onClick={() => setOpen(true)}>不開立…</button>;
  const submit = async () => {
    setBusy(true); setError("");
    const res = await fetch("/api/einvoice/void", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, reason }) }).catch(() => null);
    const b = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setError(b?.message ?? "失敗，請再試一次。"); return; }
    router.refresh();
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 220 }}>
      <span className="pd-label">{label} 不開立發票，原因：</span>
      <input className="pd-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：內部測試，已退款" />
      {error && <span role="alert" style={{ color: "var(--pd-danger)", fontSize: 13 }}>{error}</span>}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="pd-btn pd-btn--primary" disabled={busy || reason.trim().length < 2} onClick={submit}>確認不開立</button>
        <button type="button" className="pd-btn" onClick={() => setOpen(false)} disabled={busy}>取消</button>
      </div>
    </div>
  );
}
