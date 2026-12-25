// 繳費頁共用：放棄沒付完的街口／LINE Pay，改用其他方式付款（/api/pay/orders/[orderNo]/abandon）
export type AbandonResult = "released" | "paid" | "not_wallet" | "check_failed" | "not_found";

export async function abandonPayment(orderNo: string): Promise<AbandonResult> {
  const res = await fetch(`/api/pay/orders/${encodeURIComponent(orderNo)}/abandon`, { method: "POST", cache: "no-store" }).catch(() => null);
  const b = (await res?.json().catch(() => null)) as { result?: AbandonResult } | null;
  return b?.result ?? "check_failed";
}

/** 不能放棄時給車主的說明 */
export const ABANDON_MESSAGE: Record<Exclude<AbandonResult, "released" | "paid">, string> = {
  not_wallet: "信用卡驗證還在處理中，請稍候約 1 分鐘，不要重複付款。",
  check_failed: "暫時無法確認剛才的付款，請 30 秒後再按一次；若已扣款請不要重複付款。",
  not_found: "找不到剛才的付款，請重新查詢車牌。",
};

export const SWITCH_HINT = "如果您已經在街口／LINE Pay App 付款成功，請不要按，等待確認即可。";
