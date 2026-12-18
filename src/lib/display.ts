// LED 顯示板（FK 顯示卡，4 行 × 4 個中文字）文字設定與剩餘車位計算。
// 第 1 行是顯示板自己的時鐘，系統只控制第 2–4 行；空白＝不送，顯示板維持原本的字。
// 工控機 edge/ParkDodo.Edge/Lanes/DisplayTexts.cs 使用同一套預設與規則。

export type DisplayScene = "entry_idle" | "entry_car" | "entry_full" | "exit_idle" | "exit_paid" | "exit_unpaid" | "exit_no_record";
/** 第 2、3、4 行 */
export type SceneLines = [string, string, string];
export type DisplayTexts = Record<DisplayScene, SceneLines>;

export const DISPLAY_SCENES: { key: DisplayScene; label: string; hint: string }[] = [
  { key: "entry_idle", label: "入口・沒車", hint: "平常一直顯示" },
  { key: "entry_car", label: "入口・車來", hint: "辨識到車牌、開閘時" },
  { key: "entry_full", label: "入口・滿位", hint: "臨停車位已滿、不開閘" },
  { key: "exit_idle", label: "出口・沒車", hint: "平常一直顯示；全空白＝顯示板原本的字" },
  { key: "exit_paid", label: "出口・已繳費／月租", hint: "開閘放行時" },
  { key: "exit_unpaid", label: "出口・未繳費", hint: "要先掃碼付款" },
  { key: "exit_no_record", label: "出口・查無紀錄", hint: "找不到入場紀錄" },
];

export const DEFAULT_TEXTS: DisplayTexts = {
  entry_idle: ["空位 {剩餘}", "", ""],
  entry_car: ["{車牌}", "歡迎光臨", ""],
  entry_full: ["車位已滿", "", ""],
  // 預設全空白：出口維持顯示板原本的字（與加這一列之前相同），業主在後台填了才會送
  exit_idle: ["", "", ""],
  exit_paid: ["{車牌}", "一路順風", ""],
  exit_unpaid: ["請先繳費", "{金額} 元", ""],
  exit_no_record: ["查無紀錄", "請洽客服", ""],
};

export const PLACEHOLDERS = ["{車牌}", "{金額}", "{剩餘}"] as const;
/** 一行的寬度：中文字算 2、英數字算 1，最多 8（＝4 個中文字） */
export const LINE_WIDTH = 8;
// 檢查寬度時用最長的情況代入
const SAMPLE: Record<string, string> = { "{車牌}": "ABC-1234", "{金額}": "9999", "{剩餘}": "99" };

export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) < 0x80 ? 1 : 2;
  return w;
}

export function fill(line: string, values: Record<string, string>): string {
  return line.replace(/\{(車牌|金額|剩餘)\}/g, (m) => values[m] ?? "");
}

/** 合併後台設定與預設值（舊資料、缺欄位時用預設） */
export function mergeTexts(saved: unknown): DisplayTexts {
  const out = structuredClone(DEFAULT_TEXTS);
  if (!saved || typeof saved !== "object") return out;
  for (const { key } of DISPLAY_SCENES) {
    const v = (saved as Record<string, unknown>)[key];
    if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "string")) out[key] = v as SceneLines;
  }
  return out;
}

export function validateTexts(t: DisplayTexts): string | null {
  for (const { key, label } of DISPLAY_SCENES) {
    const lines = t[key];
    if (!Array.isArray(lines) || lines.length !== 3) return `${label}：格式錯誤`;
    for (let i = 0; i < 3; i++) {
      const s = lines[i];
      if (typeof s !== "string") return `${label}：格式錯誤`;
      if (/[{}]/.test(s.replace(/\{(車牌|金額|剩餘)\}/g, ""))) return `${label} 第 ${i + 2} 行：只能使用 {車牌}、{金額}、{剩餘}`;
      if (/[\u0000-\u001f]/.test(s)) return `${label} 第 ${i + 2} 行：含有不允許的字元`;
      const w = textWidth(fill(s, SAMPLE));
      if (w > LINE_WIDTH) return `${label} 第 ${i + 2} 行太長：最多 4 個中文字（或 8 個英數字）`;
    }
  }
  if (!t.entry_full.some((s) => s.trim())) return "入口・滿位：至少要有一行字，車主才知道為什麼不開閘";
  return null;
}

export interface DisplaySettings {
  texts: DisplayTexts;
  /** 晚上保留給月租的車位數 */
  monthlyReserve: number;
  /** 保留時段（當地時間 HH:MM，可跨午夜） */
  reserveFrom: string;
  reserveUntil: string;
  /** 臨停車位滿了，入口不開閘（月租車照常進場）。預設關：場內車數要靠出口雷達「已通過」訊號才準，實車驗證後再開 */
  fullBlocksEntry: boolean;
}

export const DEFAULT_DISPLAY: Omit<DisplaySettings, "texts"> = { monthlyReserve: 0, reserveFrom: "17:30", reserveUntil: "08:00", fullBlocksEntry: false };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function validateSettings(s: Omit<DisplaySettings, "texts">, totalSpaces: number): string | null {
  if (!Number.isInteger(s.monthlyReserve) || s.monthlyReserve < 0) return "保留車位數要是 0 以上的整數";
  if (s.monthlyReserve > totalSpaces) return `保留車位數不能超過總車位（${totalSpaces} 格）`;
  if (!HHMM.test(s.reserveFrom) || !HHMM.test(s.reserveUntil)) return "保留時間格式要像 17:30";
  if (s.reserveFrom === s.reserveUntil) return "保留的開始和結束時間不能相同";
  return null;
}

export const MAX_SPACES = 2000;
export function validateTotalSpaces(n: number): string | null {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SPACES) return `總車位要是 1–${MAX_SPACES} 的整數`;
  return null;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** 現在（當地時間幾點幾分）是否在保留時段內；from > until 代表跨午夜 */
export function inReserveWindow(nowMinutes: number, from: string, until: string): boolean {
  const f = minutes(from), u = minutes(until);
  return f < u ? nowMinutes >= f && nowMinutes < u : nowMinutes >= f || nowMinutes < u;
}

/**
 * 臨停車可用的空位。
 * 保留時段內：月租至少保留 monthlyReserve 格（已在場的月租車占用保留格）；時段外：月租車只算實際在場的。
 */
export function freeSpaces(a: { total: number; insideTransient: number; insideMonthly: number; monthlyReserve: number; reserveActive: boolean }): number {
  const monthly = a.reserveActive ? Math.max(a.monthlyReserve, a.insideMonthly) : a.insideMonthly;
  return Math.max(0, a.total - a.insideTransient - monthly);
}
