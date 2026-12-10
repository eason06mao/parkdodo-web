// 營運總覽（有雲端資料庫時）：依站點讀真實的場內車輛、今日進出、今日營收。
// 「今日」以台灣時間 00:00 起算。
import { pool } from "./db";

export interface LiveSiteSummary {
  code: string;
  name: string;
  address: string;
  totalSpaces: number;
  inLot: { transient: number; monthly: number; other: number; total: number };
  today: { entries: number; exits: number; revenue: number; paidCount: number };
}

const TODAY = `(date_trunc('day', now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei')`;

export async function getSiteSummaries(siteCodes: string[]): Promise<LiveSiteSummary[]> {
  if (siteCodes.length === 0) return [];
  const rows = (await pool().query(
    `SELECT s.code, s.name, s.address, s.total_spaces,
            (SELECT count(*) FILTER (WHERE p.session_type = 'transient')
               FROM parking_sessions p WHERE p.site_id = s.id AND p.status IN ('open','paid','exiting','exception')) AS in_transient,
            (SELECT count(*) FILTER (WHERE p.session_type IN ('monthly_fixed','monthly_shared'))
               FROM parking_sessions p WHERE p.site_id = s.id AND p.status IN ('open','paid','exiting','exception')) AS in_monthly,
            (SELECT count(*) FILTER (WHERE p.session_type NOT IN ('transient','monthly_fixed','monthly_shared'))
               FROM parking_sessions p WHERE p.site_id = s.id AND p.status IN ('open','paid','exiting','exception')) AS in_other,
            (SELECT count(*) FROM parking_sessions p WHERE p.site_id = s.id AND p.entry_at >= ${TODAY}) AS entries,
            (SELECT count(*) FROM parking_sessions p WHERE p.site_id = s.id AND p.exit_at >= ${TODAY}) AS exits,
            (SELECT coalesce(sum(o.amount), 0) FROM payment_orders o WHERE o.site_id = s.id AND o.status = 'paid' AND o.paid_at >= ${TODAY}) AS revenue,
            (SELECT count(*) FROM payment_orders o WHERE o.site_id = s.id AND o.status = 'paid' AND o.amount > 0 AND o.paid_at >= ${TODAY}) AS paid_count
       FROM sites s WHERE s.code = ANY($1) ORDER BY s.code`, [siteCodes])).rows;
  return rows.map((r) => {
    const transient = Number(r.in_transient), monthly = Number(r.in_monthly), other = Number(r.in_other);
    return {
      code: r.code, name: r.name, address: r.address, totalSpaces: Number(r.total_spaces),
      inLot: { transient, monthly, other, total: transient + monthly + other },
      today: { entries: Number(r.entries), exits: Number(r.exits), revenue: Number(r.revenue), paidCount: Number(r.paid_count) },
    };
  });
}
