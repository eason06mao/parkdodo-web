// 對外顯示的收費標準：一律讀資料庫「目前生效」的費率版本（後台「場站 › 費率」改了就跟著變），
// 示範模式／讀取失敗才用 siteContent 的預設值。12/24 業主：系統設定要聯動，避免前台、試算與實際收費不一致。
import { dbConfigured, pool } from "../db";
import { currentSchedule } from "../edge/service";
import { RATE } from "../siteContent";
import type { RatePlan } from "./fee";

export interface PublicRate { freeMinutes: number; unitMinutes: number; unitPrice: number; dailyCap: number | null; capHours: number; graceMinutes: number }
export interface PublicRates {
  /** 各站相同時就是那一組；不同時取第一站（頁面上另外標示「依停車場」） */
  common: PublicRate;
  /** 站名 → 費率 */
  bySite: Record<string, PublicRate>;
  /** 各站費率是否完全相同 */
  uniform: boolean;
  /** 付款後離場時間：各站相同 → 「15」；不同 → 「10–15」 */
  graceText: string;
}

const CAP_HOURS: Record<string, number> = { rolling_12h: 12, rolling_24h: 24, calendar_day: 24 };

export function toPublic(p: RatePlan): PublicRate {
  return { freeMinutes: p.freeMinutes, unitMinutes: p.unitMinutes, unitPrice: p.unitPrice, dailyCap: p.dailyCap ?? null,
    capHours: CAP_HOURS[p.capWindow] ?? 24, graceMinutes: p.exitGraceMinutes };
}

export const FALLBACK: PublicRate = { freeMinutes: RATE.freeMinutes, unitMinutes: RATE.unitMinutes, unitPrice: RATE.unitPrice,
  dailyCap: RATE.dailyCap, capHours: RATE.capHours, graceMinutes: RATE.graceMinutes };

export function summarize(bySite: Record<string, PublicRate>): PublicRates {
  const list = Object.values(bySite);
  const common = list[0] ?? FALLBACK;
  const same = (k: keyof PublicRate) => list.every((r) => r[k] === common[k]);
  const uniform = (["freeMinutes", "unitMinutes", "unitPrice", "dailyCap", "capHours", "graceMinutes"] as const).every(same);
  const g = list.map((r) => r.graceMinutes);
  const graceText = g.length && Math.min(...g) !== Math.max(...g) ? `${Math.min(...g)}–${Math.max(...g)}` : String(common.graceMinutes);
  return { common, bySite, uniform, graceText };
}

/** 讀直營站目前生效的費率（只取有費率的站） */
export async function loadPublicRates(): Promise<PublicRates> {
  if (!dbConfigured()) return summarize({});
  try {
    const sites = (await pool().query("SELECT id, name FROM sites WHERE status IN ('trial','active') AND operation_type = 'hq_owned' ORDER BY code")).rows;
    const bySite: Record<string, PublicRate> = {};
    for (const s of sites) {
      const cur = await currentSchedule(pool(), s.id);
      if (cur) bySite[s.name] = toPublic(cur.schedule.base);
    }
    return summarize(bySite);
  } catch (e) {
    console.error("[public rate]", e);
    return summarize({});
  }
}
