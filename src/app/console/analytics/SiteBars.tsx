"use client";

// 戰情板的「分站」直條圖（12/30 業主：同一個面板分出南屯、沙鹿，要有科技感）。
// 深色面板＋格線＋發光漸層柱；每一期每個場站一根（車流量：實心＝進場、空心＝出場）。
import { formatMoney } from "@/lib/format";

export const SITE_COLORS = ["#22D3EE", "#A78BFA", "#F59E0B", "#34D399"];

export interface SiteSeries { code: string; name: string; values: number[]; values2?: number[] }

export function SiteBars({ id, title, labels, series, money, legend2, height = 240, children }: {
  id: string; title: string; labels: string[]; series: SiteSeries[]; money?: boolean;
  /** 有第二組數值時（出場）的圖例文字，例：["進場", "出場"] */
  legend2?: [string, string]; height?: number; children?: React.ReactNode;
}) {
  const all = series.flatMap((s) => [...s.values, ...(s.values2 ?? [])]);
  const top = niceMax(Math.max(1, ...all));
  const fmt = (v: number) => (money ? formatMoney(v) : String(v));
  const showValues = labels.length <= 14;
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
          {labels.map((label, i) => (
            <div key={label + i} className="pd-tech-group"
              title={`${label}　${series.map((s) => `${s.name.replace(/^台中|停車場$/g, "")} ${money ? "NT$ " : ""}${fmt(s.values[i] ?? 0)}${s.values2 ? `／出 ${s.values2[i] ?? 0}` : ""}`).join("　")}`}>
              {series.map((s, si) => {
                const c = SITE_COLORS[si % SITE_COLORS.length];
                const v = s.values[i] ?? 0;
                return (
                  <div key={s.code} className="pd-tech-pair">
                    <div className="pd-tech-bar" style={{ height: `${(v / top) * 100}%`, background: `linear-gradient(to top, ${c}22, ${c})`, boxShadow: v ? `0 0 14px ${c}66` : "none", borderTopColor: c }}>
                      {showValues && v > 0 && <span className="pd-tech-val" style={{ color: c }}>{fmt(v)}</span>}
                    </div>
                    {s.values2 && (
                      <div className="pd-tech-bar pd-tech-bar--hollow" style={{ height: `${((s.values2[i] ?? 0) / top) * 100}%`, borderColor: c, background: `${c}1A` }} />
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

/** 軸的最大值取好讀的整數（1、2、4、8 × 10^n，四等分格線都是整數） */
function niceMax(v: number) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 4, 8, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}
