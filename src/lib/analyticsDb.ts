// 營收與車輛戰情板（真實資料）。業主 12/25：舊的示範／測試資料不算，一律從 2026-12-25 起算。
// 營收＝已付款訂單金額扣掉已退款（依付款時間）；車次＝入場時間；使用率＝期間內停放分鐘 ÷（總車位 × 期間分鐘）。
import { pool } from "./db";
import type { AnalyticsData, MetricPoint, Period } from "./types";

/** 戰情板統計起點（台北時間） */
export const ANALYTICS_START = "2026-12-25";

const TRUNC: Record<Period, string> = { day: "day", week: "week", month: "month", quarter: "quarter" };

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(d);
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00+08:00`); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };

/** 各統計單位預設看多長：日 14 天、週 8 週、月 6 個月、季 4 季（不早於起點） */
export function defaultRange(period: Period, today = ymd(new Date())): { from: string; to: string } {
  const back = { day: 13, week: 55, month: 182, quarter: 364 }[period];
  const from = addDays(today, -back);
  return { from: from < ANALYTICS_START ? ANALYTICS_START : from, to: today };
}

// 期別一律在資料庫用台北時間切好、轉成 YYYY-MM-DD 字串，不受伺服器時區影響
function label(period: Period, d: string): string {
  const [y, m, dd] = d.split("-").map(Number);
  if (period === "day") return `${m}/${dd}`;
  if (period === "week") return `${m}/${dd} 週`;
  if (period === "month") return `${String(y).slice(2)}/${m}`;
  return `${y} Q${Math.floor((m - 1) / 3) + 1}`;
}

export type SitePoint = { revenue: number; entries: number; exits: number };
export type LiveAnalytics = AnalyticsData & { dates: string[]; bySite: { code: string; name: string; points: SitePoint[] }[]; siteOptions: { code: string; name: string }[]; peakText: string; noPrev: boolean; site: string };

/** 營收來源：線上付款（扣退款）＋現場現金（cash_receipts） */
const REV = `(SELECT site_id, paid_at AS t, (amount - COALESCE(refunded_amount, 0)) AS amt, COALESCE(method, '其他') AS m, amount > 0 AS counted
                FROM payment_orders WHERE status IN ('paid','partially_refunded','refunded')
              UNION ALL
              SELECT site_id, received_at, amount, '現金', true FROM cash_receipts) rv`;

const pctChange = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : 0);

export async function loadAnalytics(siteCodes: string[], period: Period, fromIn: string, toIn: string): Promise<LiveAnalytics> {
  const db = pool();
  const from = fromIn < ANALYTICS_START ? ANALYTICS_START : fromIn;
  const to = toIn < from ? from : toIn;
  const start = `${from}T00:00:00+08:00`;
  const end = `${addDays(to, 1)}T00:00:00+08:00`;
  const days = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000));
  const prevStart = new Date(Date.parse(start) - days * 86_400_000).toISOString();
  const tr = TRUNC[period];

  const sites = (await db.query("SELECT id, code, name, COALESCE(total_spaces, 0) AS spaces FROM sites WHERE code = ANY($1) ORDER BY code", [siteCodes])).rows;
  const ids = sites.map((s) => s.id);
  const spaces = sites.reduce((t, s) => t + Number(s.spaces), 0);

  // 營收（每期）
  const rev = (await db.query(
    `SELECT to_char(date_trunc('${tr}', t AT TIME ZONE 'Asia/Taipei'), 'YYYY-MM-DD') AS b, site_id::text AS s, sum(amt)::bigint AS r, count(*)::int AS n
       FROM ${REV} WHERE site_id = ANY($1) AND t >= $2 AND t < $3 GROUP BY 1, 2`, [ids, start, end])).rows;
  // 進場、出場（每期）
  const ent = (await db.query(
    `SELECT to_char(date_trunc('${tr}', entry_at AT TIME ZONE 'Asia/Taipei'), 'YYYY-MM-DD') AS b, site_id::text AS s, count(*)::int AS n FROM parking_sessions
      WHERE site_id = ANY($1) AND entry_at >= $2 AND entry_at < $3 AND status <> 'voided' AND session_type <> 'exempt' GROUP BY 1, 2`, [ids, start, end])).rows;
  const ext = (await db.query(
    `SELECT to_char(date_trunc('${tr}', exit_at AT TIME ZONE 'Asia/Taipei'), 'YYYY-MM-DD') AS b, site_id::text AS s, count(*)::int AS n FROM parking_sessions
      WHERE site_id = ANY($1) AND exit_at >= $2 AND exit_at < $3 AND status <> 'voided' AND session_type <> 'exempt' GROUP BY 1, 2`, [ids, start, end])).rows;

  // 期別清單（從起點到迄日，每期一格，沒資料也顯示 0）
  const buckets = (await db.query(
    `SELECT to_char(g, 'YYYY-MM-DD') AS b FROM generate_series(date_trunc('${tr}', $1::timestamptz AT TIME ZONE 'Asia/Taipei'), date_trunc('${tr}', ($2::timestamptz - interval '1 second') AT TIME ZONE 'Asia/Taipei'), interval '${tr === "quarter" ? "3 months" : `1 ${tr}`}') AS g`,
    [start, end])).rows.map((r) => r.b as string);
  const key = (d: string) => d;
  // 依期別加總（全部場站）與依期別＋場站（12/30 業主：圖表要分南屯、沙鹿）
  const sumBy = (rows: { b: string; s: string }[], v: (r: never) => number, site?: string) => {
    const m = new Map<string, number>();
    for (const r of rows) if (!site || r.s === site) m.set(key(r.b), (m.get(key(r.b)) ?? 0) + v(r as never));
    return m;
  };
  const revV = (r: { r: string }) => Number(r.r);
  const nV = (r: { n: number }) => r.n;
  const revM = sumBy(rev, revV);
  const entM = sumBy(ent, nV);
  const extM = sumBy(ext, nV);
  const bySite = sites.map((st) => {
    const rM = sumBy(rev, revV, String(st.id)), eM = sumBy(ent, nV, String(st.id)), xM = sumBy(ext, nV, String(st.id));
    return { code: st.code as string, name: st.name as string,
      points: buckets.map((b) => ({ revenue: rM.get(b) ?? 0, entries: eM.get(b) ?? 0, exits: xM.get(b) ?? 0 })) };
  });
  const points: MetricPoint[] = buckets.map((b) => ({
    label: label(period, b),
    transient: revM.get(key(b)) ?? 0, monthly: 0, merchant: 0, entries: entM.get(key(b)) ?? 0, exits: extM.get(key(b)) ?? 0,
  }));

  // 總計與前一期比較
  const totalsQ = async (a: string, z: string) => {
    const r = (await db.query(
      `SELECT (SELECT COALESCE(sum(amt),0)::bigint FROM ${REV} WHERE site_id = ANY($1) AND t >= $2 AND t < $3) AS revenue,
              (SELECT count(*)::int FROM ${REV} WHERE site_id = ANY($1) AND t >= $2 AND t < $3 AND counted) AS paid_n,
              (SELECT count(*)::int FROM parking_sessions WHERE site_id = ANY($1) AND entry_at >= $2 AND entry_at < $3 AND status <> 'voided' AND session_type <> 'exempt') AS entries,
              (SELECT count(*)::int FROM gate_commands WHERE site_id = ANY($1) AND created_at >= $2 AND created_at < $3 AND command = 'open_once' AND requested_by IS NOT NULL) AS remote,
              (SELECT COALESCE(sum(EXTRACT(EPOCH FROM (LEAST(COALESCE(exit_at, now()), $3::timestamptz) - GREATEST(entry_at, $2::timestamptz)))) / 60, 0)
                 FROM parking_sessions WHERE site_id = ANY($1) AND entry_at < $3 AND COALESCE(exit_at, now()) > $2 AND status <> 'voided' AND session_type <> 'exempt') AS parked_min`,
      [ids, a, z])).rows[0];
    const minutes = Math.max(1, (Math.min(Date.parse(z), Date.now()) - Date.parse(a)) / 60_000);
    const occ = spaces > 0 ? Math.min(100, Math.round((Number(r.parked_min) / (spaces * minutes)) * 1000) / 10) : 0;
    const revenue = Number(r.revenue);
    return { revenue, entries: r.entries, avgTicket: r.paid_n ? Math.round(revenue / r.paid_n) : 0, occupancyPct: occ, remoteOpens: r.remote };
  };
  const totals = await totalsQ(start, end);
  const prev = prevStart >= new Date(`${ANALYTICS_START}T00:00:00+08:00`).toISOString()
    ? await totalsQ(prevStart, start) : { revenue: 0, entries: 0, avgTicket: 0, occupancyPct: 0, remoteOpens: 0 };

  // 付款方式
  const mix = (await db.query(
    `SELECT m, count(*)::int AS n FROM ${REV}
      WHERE site_id = ANY($1) AND t >= $2 AND t < $3 AND counted GROUP BY 1 ORDER BY 2 DESC LIMIT 5`, [ids, start, end])).rows;
  const mixTotal = mix.reduce((t, r) => t + r.n, 0);

  // 各站
  const siteRows = await Promise.all(sites.map(async (s) => {
    const t = await (async () => {
      const r = (await db.query(
        `SELECT (SELECT COALESCE(sum(amt),0)::bigint FROM ${REV} WHERE site_id = $1 AND t >= $2 AND t < $3) AS revenue,
                (SELECT count(*)::int FROM parking_sessions WHERE site_id = $1 AND entry_at >= $2 AND entry_at < $3 AND status <> 'voided' AND session_type <> 'exempt') AS entries,
                (SELECT COALESCE(sum(EXTRACT(EPOCH FROM (LEAST(COALESCE(exit_at, now()), $3::timestamptz) - GREATEST(entry_at, $2::timestamptz)))) / 60, 0)
                   FROM parking_sessions WHERE site_id = $1 AND entry_at < $3 AND COALESCE(exit_at, now()) > $2 AND status <> 'voided' AND session_type <> 'exempt') AS parked_min`,
        [s.id, start, end])).rows[0];
      return r;
    })();
    const minutes = Math.max(1, (Math.min(Date.parse(end), Date.now()) - Date.parse(start)) / 60_000);
    const sp = Number(s.spaces);
    return {
      name: s.name, revenue: Number(t.revenue),
      turnover: sp > 0 ? Math.round((t.entries / sp / days) * 10) / 10 : 0,
      occupancyPct: sp > 0 ? Math.min(100, Math.round((Number(t.parked_min) / (sp * minutes)) * 1000) / 10) : 0,
    };
  }));

  // 熱力圖：星期 × 小時的進場數，分 5 級
  const heat = (await db.query(
    `SELECT EXTRACT(ISODOW FROM entry_at AT TIME ZONE 'Asia/Taipei')::int AS d, EXTRACT(HOUR FROM entry_at AT TIME ZONE 'Asia/Taipei')::int AS h, count(*)::int AS n
       FROM parking_sessions WHERE site_id = ANY($1) AND entry_at >= $2 AND entry_at < $3 AND status <> 'voided' AND session_type <> 'exempt' GROUP BY 1, 2`, [ids, start, end])).rows;
  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const r of heat) grid[r.d - 1][r.h] = r.n;
  const hmax = Math.max(0, ...grid.flat());
  const heatmap = grid.map((row) => row.map((n) => (n === 0 || hmax === 0 ? 0 : Math.min(4, Math.ceil((n / hmax) * 4)))));
  let peak = { n: 0, d: 0, h: 0 };
  grid.forEach((row, d) => row.forEach((n, h) => { if (n > peak.n) peak = { n, d, h }; }));
  const DAYS = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];

  const stay = (await db.query(
    `SELECT COALESCE(avg(EXTRACT(EPOCH FROM (exit_at - entry_at)) / 60), 0)::int AS m,
            COALESCE(round(100.0 * count(*) FILTER (WHERE session_type = 'transient') / NULLIF(count(*), 0)), 0)::int AS share
       FROM parking_sessions WHERE site_id = ANY($1) AND entry_at >= $2 AND entry_at < $3 AND status <> 'voided' AND session_type <> 'exempt'`, [ids, start, end])).rows[0];

  return {
    period, from, to, points, totals,
    deltas: {
      revenue: pctChange(totals.revenue, prev.revenue), entries: pctChange(totals.entries, prev.entries),
      avgTicket: pctChange(totals.avgTicket, prev.avgTicket), occupancyPts: Math.round((totals.occupancyPct - prev.occupancyPct) * 10) / 10,
      remoteOpens: pctChange(totals.remoteOpens, prev.remoteOpens),
    },
    paymentMix: mix.map((r) => ({ label: r.m, pct: Math.round((r.n / mixTotal) * 100) })),
    sites: siteRows.sort((a, b) => b.revenue - a.revenue),
    heatmap, transientShare: stay.share, avgStayMinutes: stay.m,
    siteOptions: sites.map((s) => ({ code: s.code, name: s.name })), bySite, dates: buckets,
    peakText: peak.n ? `${DAYS[peak.d]} ${peak.h}–${peak.h + 1} 時` : "—",
    noPrev: prevStart < new Date(`${ANALYTICS_START}T00:00:00+08:00`).toISOString(), site: "",
  };
}
