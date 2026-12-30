"use client";

// 戰情板的「分站」圖表（12/30 業主：同一個面板分出南屯、沙鹿，要有科技感）。
// 三種圖（右上切換，記在這台電腦的瀏覽器）：
//   直線圖＝每站一條線＋總計線，點跟點直接連；曲線圖＝同上但平滑；綜合圖＝每站一根柱＋總計線。
// 車流量：實心＝進場、空心（線圖時為虛線）＝出場。
import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/format";
import { dayInfo } from "@/lib/billing/holidays";

export type ChartMode = "line" | "curve" | "combo";
const MODES: { key: ChartMode; label: string }[] = [
  { key: "line", label: "直線圖" }, { key: "curve", label: "曲線圖" }, { key: "combo", label: "綜合圖" },
];
const DARK = { sites: ["#22D3EE", "#A78BFA", "#F59E0B", "#34D399"], total: "#F8FAFC" };
const LIGHT = { sites: ["#0E7490", "#7C3AED", "#B45309", "#047857"], total: "#1E2A32" };

export interface SiteSeries { code: string; name: string; values: number[]; values2?: number[] }

/** 瀏覽器記住的小設定；讀寫失敗（無痕模式等）就用預設值 */
export function useStored<T extends string>(key: string, initial: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try { const s = localStorage.getItem(key) as T | null; if (s && allowed.includes(s)) setV(s); } catch { /* 用預設值 */ }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [v, (n: T) => { setV(n); try { localStorage.setItem(key, n); } catch { /* 不記也能用 */ } }];
}

const short = (n: string) => n.replace(/^台中|停車場$/g, "");

export function SiteBars({ id, title, labels, series, money, legend2, height = 240, totalLine, light, dates, children }: {
  id: string; title: string; labels: string[]; series: SiteSeries[]; money?: boolean;
  /** 有第二組數值時（出場）的圖例文字，例：["進場", "出場"] */
  legend2?: [string, string]; height?: number;
  /** 總計線的名稱（例：「總營收」）；沒給就不畫總計 */
  totalLine?: string; light?: boolean; children?: React.ReactNode;
  /** 每日統計時各期的日期（YYYY-MM-DD）：x 軸下方加星期與節日，週末／假日底色標示 */
  dates?: string[];
}) {
  const [mode, setMode] = useStored<ChartMode>(`pd.chart.${id}`, "combo", ["line", "curve", "combo"]);
  const pal = light ? LIGHT : DARK;
  const color = (i: number) => pal.sites[i % pal.sites.length];
  const n = labels.length;
  const sums = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const all = [...series.flatMap((s) => [...s.values, ...(s.values2 ?? [])]), ...(totalLine ? sums : [])];
  const top = niceMax(Math.max(4, ...all));
  const toPts = (vals: number[]) => vals.map((v, i) => ({ x: ((i + 0.5) / n) * 100, y: 100 - (v / top) * 100, v }));
  const fmt = (v: number) => (money ? formatMoney(v) : String(v));
  const bars = mode === "combo";
  const curve = mode === "curve";
  const labelsOn = n <= 14;
  const total = (s: SiteSeries) => s.values.reduce((a, b) => a + b, 0);
  const days = dates && dates.length === n ? dates.map(dayInfo) : null;
  const wide = n <= 14;

  // 線條清單：線圖時每站一條（出場虛線），兩種都有總計線
  const lines: { key: string; pts: ReturnType<typeof toPts>; c: string; dash?: boolean; label: boolean; glow: boolean; fill?: boolean }[] = [];
  if (!bars) series.forEach((s, i) => {
    lines.push({ key: `${s.code}-a`, pts: toPts(s.values), c: color(i), label: labelsOn && !totalLine, glow: true });
    if (s.values2) lines.push({ key: `${s.code}-b`, pts: toPts(s.values2), c: color(i), dash: true, label: false, glow: false });
  });
  if (totalLine) lines.push({ key: "total", pts: toPts(sums), c: pal.total, label: labelsOn, glow: true, fill: true });

  return (
    <section aria-labelledby={id} className={`pd-tech pd-span-2${light ? " pd-tech--light" : ""}`}>
      <div className="pd-tech-head">
        <h2 id={id} className="pd-tech-title">{title}</h2>
        <span className="pd-tech-toggle" role="group" aria-label="圖表種類">
          {MODES.map((m) => <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => setMode(m.key)}>{m.label}</button>)}
        </span>
      </div>
      <div className="pd-tech-legend">
        {series.map((s, i) => (
          <span key={s.code} className="pd-tech-chip">
            <i style={{ background: color(i), boxShadow: light ? "none" : `0 0 8px ${color(i)}` }} />
            {short(s.name)}<b>{money ? "NT$ " : ""}{fmt(total(s))}{money ? "" : " 次"}</b>
          </span>
        ))}
        {totalLine && <span className="pd-tech-chip"><i className="pd-tech-line" style={{ background: pal.total }} />{totalLine}<b>{money ? "NT$ " : ""}{fmt(sums.reduce((a, b) => a + b, 0))}</b></span>}
        {days?.some((d) => d.kind !== "weekday") && (
          <span className="pd-tech-chip pd-tech-chip--muted">
            <i className="pd-tech-day--weekend" style={{ background: light ? "#B45309" : "#FDBA74", borderRadius: 2 }} />週末
            <i style={{ background: light ? "#B42318" : "#BE123C", borderRadius: 2, marginLeft: 6 }} />國定假日
          </span>
        )}
        {legend2 && (bars
          ? <span className="pd-tech-chip pd-tech-chip--muted"><i className="pd-tech-solid" />{legend2[0]}<i className="pd-tech-hollow" />{legend2[1]}</span>
          : <span className="pd-tech-chip pd-tech-chip--muted"><i className="pd-tech-line pd-tech-line--muted" />{legend2[0]}<i className="pd-tech-line pd-tech-line--dash" />{legend2[1]}</span>)}
      </div>
      <div className={`pd-tech-plot${days ? " pd-tech-plot--days" : ""}`} style={{ height }}>
        <div className="pd-tech-axis" aria-hidden="true">
          {[1, 0.75, 0.5, 0.25, 0].map((f) => <span key={f}>{fmt(Math.round(top * f))}</span>)}
        </div>
        <div className="pd-tech-area" role="img"
          aria-label={`${title}：${series.map((s) => `${s.name} 合計 ${fmt(total(s))}`).join("，")}`}>
          {[0.25, 0.5, 0.75, 1].map((f) => <div key={f} className="pd-tech-grid" style={{ bottom: `${f * 100}%` }} />)}
          {lines.length > 0 && n > 0 && (
            <svg className="pd-tech-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={pal.total} stopOpacity={light ? 0.1 : 0.18} /><stop offset="1" stopColor={pal.total} stopOpacity="0" />
                </linearGradient>
              </defs>
              {lines.map((l) => (
                <g key={l.key}>
                  {l.fill && <path d={`${linePath(l.pts, curve)} L ${l.pts[n - 1].x} 100 L ${l.pts[0].x} 100 Z`} fill={`url(#${id}-fill)`} />}
                  <path d={linePath(l.pts, curve)} className="pd-tech-path"
                    style={{ stroke: l.c, strokeDasharray: l.dash ? "5 4" : undefined, strokeWidth: l.dash ? 1.8 : 2.5, filter: l.glow && !light ? `drop-shadow(0 0 4px ${l.c}AA)` : "none" }} />
                </g>
              ))}
            </svg>
          )}
          {lines.filter((l) => !l.dash).flatMap((l) => l.pts.map((p, i) => (
            <span key={`${l.key}-${i}`} className="pd-tech-dot" style={{ left: `${p.x}%`, bottom: `${100 - p.y}%`, borderColor: l.c, boxShadow: light ? "none" : `0 0 8px ${l.c}CC` }}>
              {l.label && p.v > 0 && <em style={{ color: l.c }}>{fmt(p.v)}</em>}
            </span>
          )))}
          {labels.map((label, i) => (
            <div key={label + i} className={`pd-tech-group${days && days[i].kind !== "weekday" ? ` pd-tech-group--${days[i].kind}` : ""}`}
              title={`${label}　${series.map((s) => `${short(s.name)} ${money ? "NT$ " : ""}${fmt(s.values[i] ?? 0)}${s.values2 ? `／出 ${s.values2[i] ?? 0}` : ""}`).join("　")}${totalLine ? `　${totalLine} ${money ? "NT$ " : ""}${fmt(sums[i])}` : ""}${days ? `　（週${days[i].weekday}${days[i].name ? `・${days[i].name}` : ""}）` : ""}`}>
              {bars && series.map((s, si) => {
                const c = color(si);
                const v = s.values[i] ?? 0;
                const v2 = s.values2?.[i] ?? 0;
                return (
                  <div key={s.code} className="pd-tech-pair">
                    <div className="pd-tech-bar" style={{ height: `${(v / top) * 100}%`, background: `linear-gradient(to top, ${c}22, ${c})`, boxShadow: v && !light ? `0 0 14px ${c}66` : "none", borderTopColor: c, borderTopWidth: v ? 2 : 0 }}>
                      {labelsOn && !totalLine && v > 0 && <span className="pd-tech-val" style={{ color: c }}>{fmt(v)}</span>}
                    </div>
                    {s.values2 && <div className="pd-tech-bar pd-tech-bar--hollow" style={{ height: `${(v2 / top) * 100}%`, borderColor: c, background: `${c}1A`, borderWidth: v2 ? 1.5 : 0 }} />}
                  </div>
                );
              })}
              <span className="pd-tech-x">
                {label}
                {days && (
                  <span className={`pd-tech-day pd-tech-day--${days[i].kind}`}>
                    {wide ? (days[i].name ?? `週${days[i].weekday}`) : (days[i].kind === "holiday" ? "休" : days[i].weekday)}
                  </span>
                )}
              </span>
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
