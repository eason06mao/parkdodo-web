"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  DEFAULT_TEXTS, DISPLAY_SCENES, fill, LINE_WIDTH, MAX_SPACES, textWidth, validateSettings, validateTexts, validateTotalSpaces,
  type DisplayScene, type DisplaySettings, type SceneLines,
} from "@/lib/display";

const SAMPLE = { "{車牌}": "ABC-1234", "{金額}": "120", "{剩餘}": "12" };
// 顯示板原本的字（相機出廠設定），空白行會維持這些字
const FACTORY = ["壹車壹杆", "減速慢行", "車牌識別"];

export function DisplayEditor({ siteId, totalSpaces, initial, canEdit }: { siteId: string; totalSpaces: number; initial: DisplaySettings; canEdit: boolean }) {
  const router = useRouter();
  const [s, setS] = useState<DisplaySettings>(initial);
  const [scene, setScene] = useState<DisplayScene>("entry_idle");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [total, setTotal] = useState<number>(totalSpaces);

  const setLine = (k: DisplayScene, i: number, v: string) => {
    setS((p) => { const lines = [...p.texts[k]] as SceneLines; lines[i] = v; return { ...p, texts: { ...p.texts, [k]: lines } }; });
    setMsg(null);
  };
  const problem = validateTotalSpaces(total) ?? validateTexts(s.texts) ?? validateSettings(s, total);

  const save = async () => {
    setBusy(true); setMsg(null);
    const res = await fetch(`/api/sites/${siteId}/display`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...s, totalSpaces: total }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: body.message ?? "儲存失敗。" }); return; }
    setMsg({ ok: true, text: "已儲存。工控機約 30 秒內套用（顯示板要等下一台車或下一次更新才會換字）。" });
    router.refresh();
  };

  const preview = s.texts[scene].map((l, i) => (l.trim() ? { text: fill(l, SAMPLE), mine: true } : { text: FACTORY[i], mine: false }));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="pd-card" aria-labelledby="txt-h">
        <h2 id="txt-h" className="pd-serif" style={{ margin: "0 0 6px", fontSize: 18 }}>各情況顯示的字</h2>
        <p className="pd-label" style={{ margin: "0 0 14px" }}>
          第 1 行是顯示板自己的時鐘，這裡設定第 2–4 行。每行最多 4 個中文字（或 8 個英數字）。空白＝維持顯示板原本的字。
          可用 <code>{"{車牌}"}</code>、<code>{"{金額}"}</code>、<code>{"{剩餘}"}</code>，系統會自動帶入。
        </p>
        <div className="pd-table-wrap"><table className="pd-table" style={{ width: "100%" }}>
          <thead><tr><th>情況</th><th>第 2 行</th><th>第 3 行</th><th>第 4 行</th></tr></thead>
          <tbody>
            {DISPLAY_SCENES.map(({ key, label, hint }) => (
              <tr key={key} onFocus={() => setScene(key)} onClick={() => setScene(key)} style={{ background: scene === key ? "var(--pd-surface-2, #f3f6fb)" : undefined }}>
                <td><div>{label}</div><div className="pd-label" style={{ fontSize: 12 }}>{hint}</div></td>
                {[0, 1, 2].map((i) => {
                  const v = s.texts[key][i];
                  const over = textWidth(fill(v, { "{車牌}": "ABC-1234", "{金額}": "9999", "{剩餘}": "99" })) > LINE_WIDTH;
                  return (
                    <td key={i}>
                      <input
                        className="pd-input" value={v} disabled={!canEdit} aria-label={`${label} 第 ${i + 2} 行`}
                        placeholder={DEFAULT_TEXTS[key][i] ? "" : "原本的字"}
                        onChange={(e) => setLine(key, i, e.target.value)}
                        style={{ width: "100%", minWidth: 120, borderColor: over ? "#c62828" : undefined }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table></div>
        {canEdit && (
          <p style={{ margin: "10px 0 0" }}>
            <button type="button" className="pd-btn" onClick={() => { setS((p) => ({ ...p, texts: structuredClone(DEFAULT_TEXTS) })); setMsg(null); }}>文字恢復預設</button>
          </p>
        )}
      </section>

      <div className="pd-grid pd-grid-2" style={{ alignItems: "start" }}>
        <section className="pd-card" aria-labelledby="pv-h">
          <h2 id="pv-h" className="pd-serif" style={{ margin: "0 0 10px", fontSize: 18 }}>預覽・{DISPLAY_SCENES.find((x) => x.key === scene)?.label}</h2>
          <div role="img" aria-label="顯示板預覽" style={{ background: "#111", borderRadius: 8, padding: "14px 18px", width: 220, fontFamily: "monospace", fontSize: 26, lineHeight: 1.35 }}>
            <div style={{ color: "#7c7", opacity: 0.6 }}>00:00</div>
            {preview.map((l, i) => (
              <div key={i} style={{ color: l.mine ? "#ff4d4d" : "#888", whiteSpace: "pre", overflow: "hidden" }}>{l.text || " "}</div>
            ))}
          </div>
          <p className="pd-label" style={{ margin: "8px 0 0" }}>紅字＝系統送的字；灰字＝顯示板原本的字。範例：車牌 ABC-1234、金額 120、空位 12。</p>
        </section>

        <section className="pd-card" aria-labelledby="sp-h">
          <h2 id="sp-h" className="pd-serif" style={{ margin: "0 0 10px", fontSize: 18 }}>剩餘車位與月租保留</h2>
          <p className="pd-label" style={{ margin: "0 0 12px" }}>空位＝總車位－場內臨停車－月租保留。</p>
          <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "10px 14px", alignItems: "center" }}>
            <label htmlFor="ts">總車位</label>
            <span><input id="ts" className="pd-input" type="number" min={1} max={MAX_SPACES} value={Number.isNaN(total) ? "" : total} disabled={!canEdit}
              onChange={(e) => { setTotal(e.target.value === "" ? Number.NaN : Number(e.target.value)); setMsg(null); }} style={{ width: 90 }} /> 格
              {total !== totalSpaces && !Number.isNaN(total) && <span className="pd-label">（原本 {totalSpaces} 格）</span>}</span>
            <label htmlFor="mr">月租保留車位</label>
            <span><input id="mr" className="pd-input" type="number" min={0} max={Number.isNaN(total) ? undefined : total} value={Number.isNaN(s.monthlyReserve) ? "" : s.monthlyReserve} disabled={!canEdit}
              onChange={(e) => { setS((p) => ({ ...p, monthlyReserve: e.target.value === "" ? Number.NaN : Number(e.target.value) })); setMsg(null); }} style={{ width: 90 }} /> 格</span>
            <label htmlFor="rf">保留時段</label>
            <span>
              <input id="rf" className="pd-input" type="time" value={s.reserveFrom} disabled={!canEdit} onChange={(e) => { setS((p) => ({ ...p, reserveFrom: e.target.value })); setMsg(null); }} />
              {" 到 "}
              <input aria-label="保留結束" className="pd-input" type="time" value={s.reserveUntil} disabled={!canEdit} onChange={(e) => { setS((p) => ({ ...p, reserveUntil: e.target.value })); setMsg(null); }} />
              {s.reserveFrom > s.reserveUntil && "（隔天）"}
            </span>
            <span>滿位時</span>
            <label><input type="checkbox" checked={s.fullBlocksEntry} disabled={!canEdit} onChange={(e) => { setS((p) => ({ ...p, fullBlocksEntry: e.target.checked })); setMsg(null); }} /> 入口不開閘（月租車照常進場）</label>
          </div>
          <p className="pd-label" style={{ margin: "12px 0 0" }}>保留時段外，月租車位開放給臨停車。</p>
          <p className="pd-label" style={{ margin: "6px 0 0" }}>「滿位不開閘」要等出口「車輛已通過」訊號實車確認、場內車數正確後再打勾，否則車數不準會誤擋車。</p>
        </section>

      </div>
        {canEdit ? (
          <section className="pd-card">
            {problem && <p role="alert" style={{ color: "#c62828", margin: "0 0 10px" }}>{problem}</p>}
            {msg && <p role="status" style={{ color: msg.ok ? "#2e7d32" : "#c62828", margin: "0 0 10px" }}>{msg.text}</p>}
            <button type="button" className="pd-btn pd-btn--primary" disabled={busy || !!problem} onClick={save}>{busy ? "儲存中…" : "儲存並套用到工控機"}</button>
          </section>
        ) : <p className="pd-card pd-label">你的帳號可以檢視，但不能修改。</p>}
    </div>
  );
}
