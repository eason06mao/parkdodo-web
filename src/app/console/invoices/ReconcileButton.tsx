"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** 「立即對帳」：跑一次 TapPay 對帳（含退款→發票作廢／折讓），完成後重新整理 */
export function ReconcileButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const run = async () => {
    setBusy(true); setMsg("對帳中，約需 10–30 秒…");
    const res = await fetch("/api/einvoice/reconcile", { method: "POST" }).catch(() => null);
    const b = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setMsg(b?.message ?? "對帳失敗，請稍後再試。"); return; }
    setMsg(`完成：TapPay ${b.tappayCount} 筆、一致 ${b.matched} 筆、退款 ${b.refundsDetected.length} 筆、異常 ${b.issues.length} 項`);
    router.refresh();
  };
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" className="pd-btn pd-btn--primary" onClick={run} disabled={busy}>立即對帳</button>
      {msg && <span className="pd-label">{msg}</span>}
    </div>
  );
}
