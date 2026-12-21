// 電子發票「各站是否已可開立」：光貿帳號要啟用、金鑰要設好，該站才送光貿。
// EINVOICE_SITES：可開票的站點代號（逗號分隔）。沒設時預設只有沙鹿 TXG002（12/22：南屯光貿尚未啟用）。
// 未列入的站：付款照收（業主 12/22 選 C），發票留「待開」、不送光貿、不重試；啟用後把站點加入即自動補開。
export const DEFAULT_EINVOICE_SITES = "TXG002";

export function einvoiceSites(env: Record<string, string | undefined> = process.env): Set<string> {
  const raw = env.EINVOICE_SITES ?? DEFAULT_EINVOICE_SITES;
  return new Set(raw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
}

/** 各站開發票用的統編（與 sites.invoice_seller_tax_id 一致；金鑰檢查用） */
export const SITE_TAX_IDS: { code: string; name: string; taxId: string }[] = [
  { code: "TXG001", name: "台中南屯停車場", taxId: "61079159" },
  { code: "TXG002", name: "台中沙鹿停車場", taxId: "61082892" },
];

export const NOT_ENABLED_MSG = "本站電子發票尚未啟用（光貿），付款已入帳、發票待補開";

/** 金鑰（JSON：{ 統編: App Key }）；格式錯誤當成沒設定 */
export function amegoKeys(env: Record<string, string | undefined> = process.env): Record<string, string> {
  try { return JSON.parse(env.AMEGO_KEYS ?? "{}") as Record<string, string>; } catch { return {}; }
}
