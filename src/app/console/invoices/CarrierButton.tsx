"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

type Kind = "mobile" | "email" | "donate" | "none";
const KINDS: { value: Kind; label: string; placeholder?: string }[] = [
  { value: "mobile", label: "手機條碼", placeholder: "/ABC+123" },
  { value: "email", label: "寄到 Email", placeholder: "name@example.com" },
  { value: "donate", label: "捐贈（愛心碼）", placeholder: "例：919" },
  { value: "none", label: "無載具（要留證明聯）" },
];

/** 「修改載具」：車主填錯手機條碼時，改成正確的載具並重新開立 */
export function CarrierButton({ id, label, current }: { id: string; label: string; current: string }) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("mobile");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!open) return <button type="button" className="pd-btn" onClick={() => setOpen(true)}>修改載具…</button>;
  const opt = KINDS.find((k) => k.value === kind)!;
  const submit = async () => {
    setBusy(true); setError("");
    const res = await fetch("/api/einvoice/carrier", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, kind, value, reason }) }).catch(() => null);
    const b = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setError(b?.message ?? "失敗，請再試一次。"); return; }
    setOpen(false);
    router.refresh();
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, width: 260 }}>
      <span className="pd-label">{label}，目前：{current}</span>
      <label className="pd-label" htmlFor={`${uid}k`}>改成</label>
      <select id={`${uid}k`} className="pd-input" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setValue(""); }}>
        {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select>
      {opt.placeholder && <input className="pd-input" aria-label={opt.label} value={value} placeholder={opt.placeholder} autoComplete="off"
        onChange={(e) => setValue(kind === "mobile" ? e.target.value.toUpperCase() : e.target.value)} />}
      {kind === "none" && <span className="pd-label">開立後請到光貿後台列印證明聯保存。</span>}
      <input className="pd-input" aria-label="原因" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="原因，例：車主來電更正" />
      <span className="pd-label">送出後會開出正式發票。</span>
      {error && <span role="alert" style={{ color: "var(--pd-danger)", fontSize: 13 }}>{error}</span>}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="pd-btn pd-btn--primary" disabled={busy || reason.trim().length < 2 || (kind !== "none" && !value.trim())} onClick={submit}>修改並開立</button>
        <button type="button" className="pd-btn" onClick={() => setOpen(false)} disabled={busy}>取消</button>
      </div>
    </div>
  );
}
