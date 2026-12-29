// 光貿錯誤 → 後台看得懂的說明與處理方式（代碼取自實際回覆：16、3040111、3040132）
const HINTS: [RegExp, string][] = [
  [/光貿 3040132：/, "手機條碼不存在（車主可能打錯）。請按「修改載具」。"],
  [/光貿 3040111：/, "光貿沒有可用的發票號碼。請光貿客服匯入字軌後，再按「重新開立」。"],
  [/光貿 16：/, "光貿 App Key 不正確。請重新設定該站金鑰並部署後，再按「重新開立」。"],
  [/^連線失敗/, "連不到光貿。請稍後按「重新開立」。"],
];
export function invoiceErrorHint(lastError: string | null): string | null {
  return HINTS.find(([re]) => re.test(lastError ?? ""))?.[1] ?? null;
}
/** 重送同樣的內容也不會成功的錯誤：不重試，直接列為失敗等人工處理 */
export const NO_RETRY_CODES = new Set([3040132]);
