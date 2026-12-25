"use client";

// 「人工出場」：車已經離開但系統沒記到（遙控器放行、設備故障…）；可同時記現金收款。
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MANUAL_EXIT_REASONS } from "@/lib/manualExit";

export function ManualExitButton({ id, plate }: { id: string; plate: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("remote");
  const [cash, setCash] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async () => {
    setBusy(true); setErr("");
    const res = await fetch(`/api/sessions/${id}/close`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason, cash: cash ? Number(cash) : 0, note }),
    }).catch(() => null);
    const j = (await res?.json().catch(() => ({}))) as { message?: string } | undefined;
    setBusy(false);
    if (!res?.ok) { setErr(j?.message ?? "儲存失敗，請再試一次。"); return; }
    setOpen(false); router.refresh();
  };

  if (!open) return <button type="button" className="pd-btn pd-btn--sm" onClick={() => setOpen(true)}>人工出場</button>;
  return (
    <div role="dialog" aria-label={`${plate} 人工出場`} style={{ display: "grid", gap: 8, minWidth: 220, padding: 10, border: "1px solid var(--pd-line, #E3E8EA)", borderRadius: 10, background: "#fff" }}>
      <b style={{ fontSize: 14 }}>{plate} 人工出場</b>
      <select className="pd-select" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="原因">
        {Object.entries(MANUAL_EXIT_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <input className="pd-input pd-mono" type="number" min={0} inputMode="numeric" placeholder={reason === "cash" ? "收到現金（元，必填）" : "收到現金（元，沒有免填）"} value={cash} onChange={(e) => setCash(e.target.value)} aria-label="現金金額" />
      <input className="pd-input" placeholder={reason === "other" ? "說明（必填）" : "說明（選填）"} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} aria-label="說明" />
      {err && <span role="alert" style={{ color: "var(--pd-danger, #B42318)", fontSize: 13 }}>{err}</span>}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="pd-btn pd-btn--primary pd-btn--sm" disabled={busy} onClick={submit}>{busy ? "處理中…" : "確定出場"}</button>
        <button type="button" className="pd-btn pd-btn--sm" disabled={busy} onClick={() => setOpen(false)}>取消</button>
      </div>
      <span className="pd-label" style={{ fontSize: 12 }}>出場時間記為現在；現金收款請另在光貿後台開發票。</span>
    </div>
  );
}
