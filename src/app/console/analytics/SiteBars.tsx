"use client";

// 戰情板的「分站」直條圖（12/30 業主：同一個面板分出南屯、沙鹿，要有科技感）。
// 深色面板＋格線＋發光漸層柱；每一期每個場站一根（車流量：實心＝進場、空心＝出場）。
// totalLine：加一條「總營收」折線，連接各期總和的端點，可切換直線／曲線（12/30 業主）。
import { useState } from "react";
import { formatMoney } from "@/lib/format";

export const SITE_COLORS = ["#22D3EE", "#A78BFA", "#F59E0B", "#34D399"];

export interface SiteSeries { code: string; name: string; values: number[]; values2?: number[] }

export function SiteBars({ id, title, labels, series, money, legend2, height = 240, totalLine, children }: {
  id: string; title: string; labels: string[]; series: SiteSeries[]; money?: boolean;
  /** 有第二組數值時（出場）的圖例文字，例：["進場", "出場"] */
  legend2?: [string, string]; height?: number; totalLine?: string; children?: React.ReactNode;
}) {
  const [curve, setCurve] = useState(true);
  const sums = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const all = [...series.flatMap((s) => [...s.values, ...(s.values2 ?? [])]), ...(totalLine ? sums : [])];
  const top = niceMax(Math.max(1, ...all));
  const pts = sums.map((v, i) => ({ x: ((i + 0.5) / labels.length) * 100, y: 100 - (v / top) * 100, v }));
  const fmt = (v: number) => (money ? formatMoney(v) : String(v));
  const showValues = labels.length <= 14 && !totalLine;
  const total = (s: SiteSeries) => s.values.reduce((a, b) => a + b, 0);

  return (
    <section aria-labelledby={id} className="pd-tech pd-span-2">
      <div className="pd-tech-head">
        <h2 id={id} className="pd-tech-title">{title}</h2>
        <div className="pd-tech-legend">
          {series.map((s, i) => (
            <span key={s.code} className="pd-tech-chip">
              <i style={{ background: SITE_COLORS[i % SITE_COLORS.length], boxShadow: `0 0 8px ${SITE_COLORS[i % SITE_COLORS.length]}` }} />
              {s.name.replace(/^台中|停車場$/g, "")}
              <b>{money ? "NT$ " : ""}{fmt(total(s))}{money ? "" : " 次"}</b>
            </span>
          ))}
          {totalLine && (
            <span className="pd-tech-chip"><i className="pd-tech-line" />{totalLine}<b>{money ? "NT$ " : ""}{fmt(sums.reduce((a, b) => a + b, 0))}</b></span>
          )}
          {totalLine && (
            <span className="pd-tech-toggle" role="group" aria-label="總營收線條樣式">
              <button type="button" aria-pressed={!curve} onClick={() => setCurve(false)}>直線</button>
              <button type="button" aria-pressed={curve} onClick={() => setCurve(true)}>曲線</button>
            </span>
          )}
          {legend2 && <span className="pd-tech-chip pd-tech-chip--muted"><i className="pd-tech-solid" />{legend2[0]}<i className="pd-tech-hollow" />{legend2[1]}</span>}
        </div>
      </div>
      <div className="pd-tech-plot" style={{ height }}>
        <div className="pd-tech-axis" aria-hidden="true">
          {[1, 0.75, 0.5, 0.25, 0].map((f) => <span key={f}>{fmt(Math.round(top * f))}</span>)}
        </div>
        <div className="pd-tech-area" role="img"
          aria-label={`${title}：${series.map((s) => `${s.name} 合計 ${fmt(total(s))}`).join("，")}`}>
          {[0.25, 0.5, 0.75, 1].map((f) => <div key={f} className="pd-tech-grid" style={{ bottom: `${f * 100}%` }} />)}
          {totalLine && pts.length > 0 && (
            <>
              <svg className="pd-tech-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#F8FAFC" stopOpacity="0.18" /><stop offset="1" stopColor="#F8FAFC" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={`${linePath(pts, curve)} L ${pts[pts.length - 1].x} 100 L ${pts[0].x} 100 Z`} fill={`url(#${id}-fill)`} />
                <path d={linePath(pts, curve)} className="pd-tech-path" />
              </svg>
              {pts.map((p, i) => (
                <span key={i} className="pd-tech-dot" style={{ left: `${p.x}%`, bottom: `${100 - p.y}%` }}>
                  {labels.length <= 14 && p.v > 0 && <em>{fmt(p.v)}</em>}
                </span>
              ))}
            </>
          )}
          {labels.map((label, i) => (
            <div key={label + i} className="pd-tech-group"
              title={`${label}　${series.map((s) => `${s.name.replace(/^台中|停車場$/g, "")} ${money ? "NT$ " : ""}${fmt(s.values[i] ?? 0)}${s.values2 ? `／出 ${s.values2[i] ?? 0}` : ""}`).join("　")}`}>
              {series.map((s, si) => {
                const c = SITE_COLORS[si % SITE_COLORS.length];
                const v = s.values[i] ?? 0;
                return (
                  <div key={s.code} className="pd-tech-pair">
                    <div className="pd-tech-bar" style={{ height: `${(v / top) * 100}%`, background: `linear-gradient(to top, ${c}22, ${c})`, boxShadow: v ? `0 0 14px ${c}66` : "none", borderTopColor: c, borderTopWidth: v ? 2 : 0 }}>
                      {showValues && v > 0 && <span className="pd-tech-val" style={{ color: c }}>{fmt(v)}</span>}
                    </div>
                    {s.values2 && (
                      <div className="pd-tech-bar pd-tech-bar--hollow" style={{ height: `${((s.values2[i] ?? 0) / top) * 100}%`, borderColor: c, background: `${c}1A`, borderWidth: s.values2[i] ? 1.5 : 0 }} />
                    )}
                  </div>
                );
              })}
              <span className="pd-tech-x">{label}</span>
            </div>
          ))}
        </div>
      </div>
      {children}
    </section>
  );
}

/** 折線路徑：直線＝依序連點；曲線＝Catmull-Rom 轉貝茲（不超出相鄰點的高低，避免畫出負值） */
function linePath(pts: { x: number; y: number }[], curve: boolean) {
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (!curve) return pts.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" ");
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const clamp = (y: number) => Math.min(Math.max(y, Math.min(p1.y, p2.y)), Math.max(p1.y, p2.y));
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: clamp(p1.y + (p2.y - p0.y) / 6) };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: clamp(p2.y - (p3.y - p1.y) / 6) };
    d += ` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`;
  }
  return d;
}

/** 軸的最大值取好讀的整數（1、2、4、8 × 10^n，四等分格線都是整數） */
function niceMax(v: number) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 4, 8, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}
