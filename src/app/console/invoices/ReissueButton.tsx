"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** 「重新開立」：先顯示筆數與金額，確認後把失敗的發票排回待開（單筆、整批共用） */
export function ReissueButton({ ids, label, summary, primary }: { ids: string[]; label: string; summary: string; primary?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const run = async () => {
    setBusy(true); setError("");
    const res = await fetch("/api/einvoice/reissue", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => null);
    const b = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setError(b?.message ?? "失敗，請再試一次。"); return; }
    setOpen(false);
    setMsg(`已排入 ${b.queued} 筆，系統每分鐘約開 10 筆，請稍後重新整理。`);
    router.refresh();
  };
  if (!open) {
    return (
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {ids.length > 0 && <button type="button" className={`pd-btn${primary ? " pd-btn--primary" : ""}`} onClick={() => { setOpen(true); setMsg(""); }}>{label}</button>}
        {msg && <span role="status" className="pd-label">{msg}</span>}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 220 }}>
      <span className="pd-label">{summary}，會開出正式發票，確定嗎？</span>
      {error && <span role="alert" style={{ color: "var(--pd-danger)", fontSize: 13 }}>{error}</span>}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="pd-btn pd-btn--primary" onClick={run} disabled={busy}>確認開立</button>
        <button type="button" className="pd-btn" onClick={() => setOpen(false)} disabled={busy}>取消</button>
      </div>
    </div>
  );
}
