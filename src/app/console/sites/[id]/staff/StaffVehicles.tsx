"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { StaffVehicle } from "@/lib/staffVehicles";

export function StaffVehicles({ siteId, list, canEdit }: { siteId: string; list: StaffVehicle[]; canEdit: boolean }) {
  const router = useRouter();
  const [plate, setPlate] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const res = await fetch(`/api/sites/${siteId}/staff-vehicles`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plate, label }) }).catch(() => null);
    const b = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setMsg({ ok: false, text: b?.message ?? "儲存失敗。" }); return; }
    setPlate(""); setLabel("");
    setMsg({ ok: true, text: "已加入。工控機約 30 秒內套用。" });
    router.refresh();
  };

  const remove = async (v: StaffVehicle) => {
    if (!window.confirm(`把 ${v.plate} 從管理人員車輛移除？之後會照一般臨停收費。`)) return;
    setBusy(true); setMsg(null);
    const res = await fetch(`/api/sites/${siteId}/staff-vehicles?vid=${v.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setMsg({ ok: false, text: "刪除失敗，請再試一次。" }); return; }
    router.refresh();
  };

  return (
    <section className="pd-card" style={{ display: "grid", gap: 14 }}>
      <p className="pd-label" style={{ margin: 0 }}>
        名單上的車：入口、出口自動開閘，不收費，不算場內車數（剩餘車位），也不列入營運戰情板。停車紀錄會標為「特殊通行」。
      </p>
      {list.length === 0 ? <p style={{ margin: 0 }}>目前沒有管理人員車輛。</p> : (
        <div className="pd-table-wrap"><table className="pd-table" style={{ width: "100%" }}>
          <thead><tr><th>車牌</th><th>說明</th><th>加入</th>{canEdit && <th />}</tr></thead>
          <tbody>
            {list.map((v) => (
              <tr key={v.id}>
                <td className="pd-mono">{v.plate}</td>
                <td>{v.label || "—"}</td>
                <td className="pd-label">{v.createdBy ?? "—"}・{new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short" }).format(new Date(v.createdAt))}</td>
                {canEdit && <td><button type="button" className="pd-btn" onClick={() => void remove(v)} disabled={busy}>移除</button></td>}
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {canEdit && (
        <form onSubmit={add} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
          <div className="pd-field"><label htmlFor="sv-plate">車牌</label>
            <input id="sv-plate" className="pd-input" placeholder="ABC-1234" value={plate} onChange={(e) => setPlate(e.target.value)} required /></div>
          <div className="pd-field"><label htmlFor="sv-label">說明（選填）</label>
            <input id="sv-label" className="pd-input" placeholder="例：CEO" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} /></div>
          <button type="submit" className="pd-btn pd-btn--primary" disabled={busy || !plate.trim()}>{busy ? "處理中…" : "加入名單"}</button>
        </form>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} style={{ margin: 0, color: msg.ok ? "var(--pd-ok, #1E7A4F)" : "var(--pd-danger, #B42318)" }}>{msg.text}</p>}
    </section>
  );
}
