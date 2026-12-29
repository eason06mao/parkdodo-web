// 手機條碼是否存在：付款前向光貿「手機條碼查詢」（/json/barcode，光貿再問財政部）確認。
// 12/29 業主：打錯條碼的車主要在付款前就被提醒（BWU6511 就是條碼不存在，光貿開立時退件 3040132）。
// 原則：只有光貿明確說「條碼不存在／錯誤」才擋；光貿或財政部故障、看不懂的回覆一律放行（不能因此讓車主付不了錢）。
import { AMEGO_TEST, amegoPost, type AmegoCred } from "./amego";
import { amegoKeys } from "./sites";
import { isMobileBarcode } from "../invoice";

export type BarcodeStatus = "ok" | "not_found" | "unknown";

const cache = new Map<string, { at: number; status: BarcodeStatus }>();
const TTL_MS = 10 * 60_000;

/** 用任一站的正式金鑰查（查詢不分站）；都沒有就用光貿公開的測試公司 */
function anyCred(): AmegoCred {
  const keys = amegoKeys();
  const taxId = Object.keys(keys).find((k) => keys[k]?.trim());
  return taxId ? { taxId, appKey: keys[taxId].trim() } : AMEGO_TEST;
}

/** 光貿回覆 → 結果。code 0 = 條碼存在；其餘只有訊息明確指向條碼本身才算不存在 */
export function interpretBarcodeReply(r: { code: number; msg: string }): BarcodeStatus {
  if (r.code === 0) return "ok";
  const msg = r.msg ?? "";
  if (/簽名|sign|時間|time|IP|權限|系統|維護|逾時|timeout|財政部/i.test(msg)) return "unknown";
  if (/不存在|查無|錯誤|無效|not\s*exist|invalid/i.test(msg)) return "not_found";
  return "unknown";
}

export async function checkMobileBarcode(barcode: string, fetchImpl: typeof fetch = fetch): Promise<BarcodeStatus> {
  const code = barcode.trim().toUpperCase();
  if (!isMobileBarcode(code)) return "not_found";
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.status;
  let status: BarcodeStatus = "unknown";
  try {
    // 光貿文件範例欄位寫 barCode，有 SDK 用 Barcode；兩個都帶
    const r = await amegoPost(anyCred(), "/json/barcode", { barCode: code, Barcode: code }, fetchImpl);
    status = interpretBarcodeReply(r);
    console.log(`[barcode check] code=${r.code} msg=${r.msg} → ${status}`);
  } catch (e) {
    console.error("[barcode check]", e);
  }
  if (status !== "unknown") cache.set(code, { at: Date.now(), status });
  return status;
}

export const BARCODE_NOT_FOUND_MSG = "查無此手機條碼，請確認輸入是否正確。";
