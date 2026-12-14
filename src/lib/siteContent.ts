// 公司網站（parkdodo.tw）的內容：要修改公司資料、場站、政策，只改這個檔案。
// 值為 null 的欄位在網頁上會顯示「待補」，上線前必須填好（統一金流審核會看）。
import { DEFAULT_PLAN, type RatePlan } from "./billing/fee";

export const COMPANY = {
  brand: "ParkDodo",
  name: "車格跳動有限公司",
  taxId: "62171653",
  address: "臺中市西區大昌街216號1樓",
  email: "service@parkdodo.tw",
  phone: "0963308206" as string | null,   // 客服電話（業主 2026-12-14 同意公開，與場內看板一致）
  policyDate: "2026 年 11 月 15 日",       // 政策公告日期
};

export interface PublicSite {
  code: string; name: string; taxId: string;
  address: string | null;                  // 完整地址
  hours: string | null;                    // 例：24 小時
  spaces: number | null;                   // 車位數
}

export const SITES: PublicSite[] = [
  { code: "TXG001", name: "台中南屯停車場", taxId: "61079159", address: "408臺中市南屯區惠中里大墩十二街458號", hours: "24 小時", spaces: 30 },
  { code: "TXG002", name: "台中沙鹿停車場", taxId: "61082892", address: "433臺中市沙鹿區竹林里中山路128-33號", hours: "24 小時", spaces: 30 },
];

/**
 * 兩站目前的費率（業主 2026-12-14，與場內看板一致）：免費 10 分鐘、每半小時 20 元、入場起每 12 小時最高 180 元。
 * 資料庫的費率版本由 db/seed 寫入同一份內容；之後在後台改費率時，這裡也要一起改（網站價目表）。
 */
export const SITE_PLAN: RatePlan = { ...DEFAULT_PLAN, unitPrice: 20, dailyCap: 180, capWindow: "rolling_12h" };

/** 收費標準（網站價目表） */
export const RATE = {
  freeMinutes: SITE_PLAN.freeMinutes,
  unitMinutes: SITE_PLAN.unitMinutes,
  unitPrice: SITE_PLAN.unitPrice,
  graceMinutes: SITE_PLAN.exitGraceMinutes,
  dailyCap: SITE_PLAN.dailyCap,
  /** 上限期間：入場起每 12 小時 */
  capHours: 12,
  /** 月租（每月） */
  monthlyPrice: 2500,
};

/** 退款：業主確認後把 confirmed 改成 true */
export const REFUND = {
  confirmed: true,   // 業主 2026-11-15 確認
  days: 7,   // 查證後幾個工作天內退款
};

/** 月租：業主決定要不要放、怎麼申請 */
export const MONTHLY = {
  show: true,
  lineUrl: null as string | null,   // LINE 官方帳號加好友連結（例：https://lin.ee/xxxx）；提供後顯示
  howTo: "每月 NT$ 2,500。月租請來電 0963308206 或來信 service@parkdodo.tw 洽詢，也可以在場內掃描會員 QR Code 登記「我想租月租」，我們會與你聯絡。",
};
