"use client";

// 帳號權限（真實資料）：開通 Gmail、指派角色與站點、修改、停用／恢復、重設 Google 綁定。
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Chip } from "@/components/Chip";

export interface StaffRow {
  id: string; name: string; email: string; status: "invited" | "active" | "locked" | "disabled";
  role: string | null; siteCode: string | null; siteName: string | null;
  googleLinked: boolean; lastLoginAt: string | null; invitedBy: string | null;
}
export interface RoleOpt { code: string; name: string; desc: string; siteScoped: boolean }

const STATUS = {
  invited: { label: "待首次登入", tone: "info" }, active: { label: "啟用", tone: "ok" },
  locked: { label: "鎖定", tone: "danger" }, disabled: { label: "停用", tone: "neutral" },
} as const;

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";

export function StaffAccounts({ rows, roles, sites, meId }: { rows: StaffRow[]; roles: RoleOpt[]; sites: { code: string; name: string }[]; meId: string }) {
  const router = useRouter();
  const [form, setForm] = useState<null | { id?: string; name: string; email: string; role: string; siteCode: string }>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const roleName = (c: string | null) => roles.find((r) => r.code === c)?.name ?? "（未指派）";
  const roleDef = roles.find((r) => r.code === form?.role);

  async function call(url: string, method: string, body: unknown, okText: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = (await res.json().catch(() => ({}))) as { message?: string; mailed?: boolean };
      if (!res.ok) { setMsg({ ok: false, text: j.message ?? "操作失敗，請稍後再試。" }); setBusy(false); return false; }
      setMsg({ ok: true, text: j.mailed === false ? `${okText}（通知信沒寄出，請自己通知對方用 Gmail 登入）` : okText });
      setForm(null); router.refresh();
    } catch { setMsg({ ok: false, text: "網路連線有問題，請稍後再試。" }); }
    setBusy(false); return true;
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const siteCode = roleDef?.siteScoped ? form.siteCode || null : null;
    if (form.id) void call(`/api/accounts/${form.id}`, "PATCH", { action: "role", role: form.role, siteCode }, "已修改角色，對方下次登入生效。");
    else void call("/api/accounts", "POST", { name: form.name, email: form.email, role: form.role, siteCode }, `已開通 ${form.email}，並寄出通知信。`);
  };

  const act = (r: StaffRow, action: "disable" | "enable" | "reset_google") => {
    const q = { disable: `確定停用「${r.name}」？停用後立即登出、不能再登入。`, enable: `恢復「${r.name}」的帳號？`, reset_google: `重設「${r.name}」的 Google 綁定？對方下次用 ${r.email} 重新登入即可（換手機、換帳號時用）。` }[action];
    if (!window.confirm(q)) return;
    void call(`/api/accounts/${r.id}`, "PATCH", { action }, { disable: "已停用。", enable: "已恢復。", reset_google: "已重設 Google 綁定。" }[action]);
  };

  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
        <button className="pd-btn pd-btn--primary" onClick={() => { setMsg(null); setForm({ name: "", email: "", role: "hq_support", siteCode: sites[0]?.code ?? "" }); }}>開通帳號</button>
      </div>
      {msg && <p role="status" style={{ margin: "0 0 12px", padding: "10px 14px", borderRadius: 10, background: msg.ok ? "#EEF5F3" : "#FDECEA", color: msg.ok ? "var(--pd-accent-hover)" : "#B42318" }}>{msg.text}</p>}

      {form && (
        <form onSubmit={submit} className="pd-card" style={{ display: "grid", gap: 14, marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{form.id ? `修改角色：${form.name}` : "開通新帳號"}</h2>
          {!form.id && (
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
              <div className="pd-field"><label htmlFor="sn">姓名</label>
                <input id="sn" className="pd-input" required maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="pd-field"><label htmlFor="se">Gmail（登入用的 Google 帳號）</label>
                <input id="se" className="pd-input" type="email" required placeholder="name@gmail.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            </div>
          )}
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
            <legend className="pd-label" style={{ marginBottom: 6 }}>角色</legend>
            {roles.map((r) => (
              <label key={r.code} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 12px", borderRadius: 10, border: `2px solid ${form.role === r.code ? "var(--pd-accent)" : "var(--pd-line, #E3E8EA)"}`, cursor: "pointer" }}>
                <input type="radio" name="role" value={r.code} checked={form.role === r.code} onChange={() => setForm({ ...form, role: r.code })} style={{ marginTop: 4 }} />
                <span><b>{r.name}</b><br /><span className="pd-label">{r.desc}</span></span>
              </label>
            ))}
          </fieldset>
          {roleDef?.siteScoped && (
            <div className="pd-field"><label htmlFor="ss">負責站點</label>
              <select id="ss" className="pd-input" value={form.siteCode} onChange={(e) => setForm({ ...form, siteCode: e.target.value })}>
                <option value="">全部站點</option>
                {sites.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select></div>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <button type="submit" className="pd-btn pd-btn--primary" disabled={busy}>{busy ? "處理中…" : form.id ? "儲存" : "開通並寄通知信"}</button>
            <button type="button" className="pd-btn" onClick={() => setForm(null)}>取消</button>
          </div>
        </form>
      )}

      <section aria-label="帳號清單" className="pd-card" style={{ padding: 0, overflow: "hidden" }}>
        <div className="pd-table-wrap">
          <table className="pd-table">
            <thead><tr><th>姓名</th><th>角色與範圍</th><th>狀態</th><th>最後登入</th><th>操作</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const me = r.id === meId;
                return (
                  <tr key={r.id} style={r.status === "disabled" ? { opacity: 0.55 } : undefined}>
                    <td><div style={{ fontWeight: 500 }}>{r.name}{me && <span className="pd-label">（你）</span>}</div><div className="pd-label">{r.email}</div></td>
                    <td><Chip tone="info">{roleName(r.role)}</Chip> <span className="pd-label">{r.siteName ?? "全部站點"}</span></td>
                    <td><Chip tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Chip></td>
                    <td className="pd-mono">{fmt(r.lastLoginAt)}</td>
                    <td>
                      {me ? <span className="pd-label">—</span> : (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {r.status !== "disabled" && <button className="pd-btn pd-btn--sm" disabled={busy} onClick={() => { setMsg(null); setForm({ id: r.id, name: r.name, email: r.email, role: r.role ?? "hq_support", siteCode: r.siteCode ?? "" }); }}>修改</button>}
                          {r.status !== "disabled"
                            ? <button className="pd-btn pd-btn--sm" disabled={busy} onClick={() => act(r, "disable")}>停用</button>
                            : <button className="pd-btn pd-btn--sm" disabled={busy} onClick={() => act(r, "enable")}>恢復</button>}
                          {r.googleLinked && <button className="pd-btn pd-btn--sm" disabled={busy} onClick={() => act(r, "reset_google")}>重設 Google</button>}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <p className="pd-label" style={{ marginTop: 12, lineHeight: 1.7 }}>
        只有開通過的 Gmail 能登入後台。修改角色或停用後，對方會立即登出。遠端開閘、退款、改費率都記錄在本人名下。
      </p>
    </>
  );
}
