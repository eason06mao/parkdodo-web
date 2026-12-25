// 對外顯示的收費標準：一律讀資料庫「目前生效」的費率版本（後台「場站 › 費率」改了就跟著變），
// 示範模式／讀取失敗才用 siteContent 的預設值。12/24 業主：系統設定要聯動，避免前台、試算與實際收費不一致。
import { dbConfigured, pool } from "../db";
import { currentSchedule } from "../edge/service";
import { RATE } from "../siteContent";
import type { RatePlan } from "./fee";

export interface PublicRate {
  freeMinutes: number; unitMinutes: number; unitPrice: number; dailyCap: number | null; capHours: number; graceMinutes: number;
  /** 假日（週六日＋國定假日）費率；沒有就是平假日同價 */
  holidayPrice: number | null; holidayCap: number | null;
  /** 一句話的收費說明（官網、條款用） */
  text: string;
}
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

const capText = (cap: number | null, capWindow: string) => cap === null ? "無上限"
  : capWindow === "calendar_day" ? `當日最高 ${cap} 元（自入場起算至當日 24:00，跨日重新計費）`
  : `入場起每 ${CAP_HOURS[capWindow] ?? 24} 小時最高 ${cap} 元，超過重新累計`;

export function rateText(p: RatePlan): string {
  const free = p.freeMinutes > 0 ? `${p.freeMinutes} 分鐘內免費；` : "";
  if (p.holiday) {
    return `${free}平日每 ${p.unitMinutes} 分鐘 ${p.unitPrice} 元、${capText(p.dailyCap ?? null, p.capWindow)}；`
      + `假日（週六日及國定假日）每 ${p.unitMinutes} 分鐘 ${p.holiday.unitPrice} 元、${capText(p.holiday.dailyCap, "calendar_day")}`;
  }
  return `${free}每 ${p.unitMinutes} 分鐘 ${p.unitPrice} 元、${capText(p.dailyCap ?? null, p.capWindow)}`;
}

export function toPublic(p: RatePlan): PublicRate {
  return { freeMinutes: p.freeMinutes, unitMinutes: p.unitMinutes, unitPrice: p.unitPrice, dailyCap: p.dailyCap ?? null,
    capHours: CAP_HOURS[p.capWindow] ?? 24, graceMinutes: p.exitGraceMinutes,
    holidayPrice: p.holiday?.unitPrice ?? null, holidayCap: p.holiday ? p.holiday.dailyCap : null, text: rateText(p) };
}

export const FALLBACK: PublicRate = { freeMinutes: RATE.freeMinutes, unitMinutes: RATE.unitMinutes, unitPrice: RATE.unitPrice,
  dailyCap: RATE.dailyCap, capHours: RATE.capHours, graceMinutes: RATE.graceMinutes, holidayPrice: null, holidayCap: null,
  text: `${RATE.freeMinutes} 分鐘內免費；每 ${RATE.unitMinutes} 分鐘 ${RATE.unitPrice} 元、入場起每 ${RATE.capHours} 小時最高 ${RATE.dailyCap} 元，超過重新累計` };

export function summarize(bySite: Record<string, PublicRate>): PublicRates {
  const list = Object.values(bySite);
  const common = list[0] ?? FALLBACK;
  const same = (k: keyof PublicRate) => list.every((r) => r[k] === common[k]);
  const uniform = (["freeMinutes", "unitMinutes", "unitPrice", "dailyCap", "capHours", "graceMinutes", "holidayPrice", "holidayCap"] as const).every(same);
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
