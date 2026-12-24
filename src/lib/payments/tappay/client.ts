// TapPay（喬睿科技）Direct Pay 串接（伺服器端）。
// 依據：TapPay Developer Document - Backend（Pay by Prime、Frontend Redirect、Backend Notify、Record、Refund）、
//       Direct Pay - Frontend（TapPay Fields、getPrime、測試卡）、docs.tappaysdk.com（2026-12-14 取得）。
//   Sandbox https://sandbox.tappaysdk.com/tpc/...，Production https://prod.tappaysdk.com/tpc/...；header x-api-key = Partner Key。
//   ⚠️ TapPay 後台「開發人員內容／系統設定」要先綁定伺服器對外 IP（測試、正式分開），否則回 4／10002「IP mismatch」。
//   Backend Notify 沒有簽章：收到通知一律再用 Record API 查一次，以查詢結果入帳。
import type { OrderOutcome } from "../provider";

export type TappayEnv = "sandbox" | "production";

export interface TappayConfig {
  env: TappayEnv;
  partnerKey: string;   // 密鑰：只放 Secret Manager，不寫 log
  merchantId: string;   // 商家代號（TapPay 後台「商家管理」的 Merchant ID）
  appId: string;        // 前端 SDK 用，會出現在網頁上（公開）
  appKey: string;       // 前端 SDK 用，會出現在網頁上（公開）
  threeDS: boolean;     // 3D 驗證，預設開
}

/**
 * 環境變數：TAPPAY_ENV（sandbox／production）、TAPPAY_PARTNER_KEY、TAPPAY_APP_ID、TAPPAY_APP_KEY、
 * TAPPAY_MERCHANT_ID（每站可另設 TAPPAY_MERCHANT_ID_TXG001）、TAPPAY_3DS（off 才關閉）。少任何一個回傳 null（未開通）。
 */
export function loadTappayConfig(env: Record<string, string | undefined> = process.env, siteCode?: string | null): TappayConfig | null {
  const sfx = siteCode && /^[A-Za-z0-9]+$/.test(siteCode) ? `_${siteCode.toUpperCase()}` : "";
  const merchantId = ((sfx && env[`TAPPAY_MERCHANT_ID${sfx}`]?.trim()) || env.TAPPAY_MERCHANT_ID?.trim()) ?? "";
  const partnerKey = env.TAPPAY_PARTNER_KEY?.trim() ?? "";
  const appId = env.TAPPAY_APP_ID?.trim() ?? "";
  const appKey = env.TAPPAY_APP_KEY?.trim() ?? "";
  if (!merchantId || !partnerKey || !appId || !appKey) return null;
  if (!/^\d+$/.test(appId)) throw new Error("TAPPAY_APP_ID 應為數字");
  return {
    env: env.TAPPAY_ENV?.trim() === "production" ? "production" : "sandbox",
    partnerKey, merchantId, appId, appKey,
    threeDS: !/^(off|false|0|no)$/i.test(env.TAPPAY_3DS?.trim() ?? ""),
  };
}

/** 付款方式：信用卡（TapPay Fields）、Apple Pay、Google Pay。三種都用 Pay by Prime 扣款，錢一樣走信用卡收單銀行。 */
export type TappayMethod = "card" | "applepay" | "googlepay" | "linepay" | "jkopay";
export const METHOD_LABEL: Record<TappayMethod, string> = { card: "信用卡", applepay: "Apple Pay", googlepay: "Google Pay", linepay: "LINE Pay", jkopay: "街口支付" };
/** 跳到 App 付款再回來的電子支付（Pay by Prime 一定要帶 result_url，回應 payment_url） */
export const REDIRECT_METHODS: ReadonlySet<TappayMethod> = new Set(["linepay", "jkopay"]);

export interface WalletConfig {
  applePay?: { merchantIdentifier: string };      // TapPay 後台「Apple Pay on the Web」申請後取得（merchant. 開頭）
  googlePay?: { googleMerchantId: string | null }; // 正式環境必填（Google Pay 商家 ID）；測試環境可空白
  linePay?: true;                                  // TapPay 的 LINE Pay 專用商家（TAPPAY_MERCHANT_ID_LINEPAY）
  jkoPay?: true;                                   // TapPay 的街口專用商家（TAPPAY_MERCHANT_ID_JKOPAY）
  merchantName: string;
}

/**
 * 手機錢包設定（公開資料，會出現在網頁上）：
 *   TAPPAY_WALLETS＝applepay,googlepay（要開哪些）
 *   TAPPAY_APPLE_MERCHANT_ID＝Apple Pay merchant identifier（自己向 Apple 申請的是 merchant. 開頭；
 *     用 TapPay Portal「Apple Pay On The Web」代申請的是 TapPay 給的英數字串，例 APME 開頭）；TAPPAY_GOOGLE_MERCHANT_ID＝Google Pay 商家 ID（正式環境必填）
 * 設定不完整的錢包就不顯示，車主只會看到信用卡。
 */
export function loadWalletConfig(env: Record<string, string | undefined> = process.env): WalletConfig {
  const on = new Set((env.TAPPAY_WALLETS ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean));
  const prod = env.TAPPAY_ENV?.trim() === "production";
  const apple = env.TAPPAY_APPLE_MERCHANT_ID?.trim() ?? "";
  const google = env.TAPPAY_GOOGLE_MERCHANT_ID?.trim() ?? "";
  return {
    ...(on.has("applepay") && /^(merchant\.[A-Za-z0-9._-]+|[A-Za-z0-9]{8,64})$/.test(apple) ? { applePay: { merchantIdentifier: apple } } : {}),
    ...(on.has("googlepay") && (google || !prod) ? { googlePay: { googleMerchantId: google || null } } : {}),
    // 電子支付一定要有自己的 TapPay 商家（TapPay 後台另外開通），沒設商家就不顯示
    ...(on.has("linepay") && env.TAPPAY_MERCHANT_ID_LINEPAY?.trim() ? { linePay: true as const } : {}),
    ...(on.has("jkopay") && env.TAPPAY_MERCHANT_ID_JKOPAY?.trim() ? { jkoPay: true as const } : {}),
    merchantName: "車格跳動有限公司",
  };
}

/** 各付款方式用的 TapPay 商家：可分別設 TAPPAY_MERCHANT_ID_APPLEPAY／_GOOGLEPAY（TapPay 有時會為錢包另開商家），沒設就用信用卡的 */
export function merchantFor(cfg: TappayConfig, method: TappayMethod, env: Record<string, string | undefined> = process.env): string {
  if (method === "card") return cfg.merchantId;
  return env[`TAPPAY_MERCHANT_ID_${method.toUpperCase()}`]?.trim() || cfg.merchantId;
}

export const apiBase = (env: TappayEnv) => `https://${env === "production" ? "prod" : "sandbox"}.tappaysdk.com/tpc/`;

/** 前端 SDK 版本：TapPay 後台「最近更新項目」SDK-JS 最新 v5.19.1（2024/10/15）；v5.14.0 起改用 /sdk/tpdirect/ 路徑 */
export const WEB_SDK_URL = "https://js.tappaysdk.com/sdk/tpdirect/v5.19.1";

async function call(cfg: TappayConfig, path: string, body: Record<string, unknown>) {
  const res = await fetch(apiBase(cfg.env) + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": cfg.partnerKey },
    body: JSON.stringify({ partner_key: cfg.partnerKey, ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: Record<string, unknown>;
  try { data = JSON.parse(text); } catch { throw new Error(`TapPay 回應不是 JSON（HTTP ${res.status}）`); }
  return data;
}

export interface PayByPrimeInput {
  prime: string; orderNo: string; amount: number; details: string;
  cardholder: { phone_number: string; name: string; email: string };
  frontendRedirectUrl: string; backendNotifyUrl: string;
  /** 扣款用的 TapPay 商家（預設信用卡的）；skip3DS：只有錢包專用商家（不收一般卡片）才可以不走 3D */
  merchantId?: string; skip3DS?: boolean;
  /** LINE Pay／街口：跳到 App 付款，一定要帶 result_url（不走信用卡 3D） */
  redirect?: boolean;
}

/** Pay by Prime 回應（只取我們會用的欄位） */
export interface PayByPrimeResult {
  status: number; msg: string; recTradeId: string; paymentUrl: string | null; amount: number | null;
  orderNumber: string; acquirer: string; lastFour: string | null;
}

/**
 * 用前端拿到的 prime 扣款。prime 90 秒內有效、只能用一次。
 * order_number＝bank_transaction_id＝我們的訂單編號（唯一，重送也不會重複扣款：TapPay 6001 Duplicate bank_transaction_id）。
 * 3D 驗證開啟時回傳 payment_url，要把車主導過去完成驗證，結果以 Backend Notify＋Record 查詢為準。
 */
export async function payByPrime(cfg: TappayConfig, i: PayByPrimeInput): Promise<PayByPrimeResult> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(i.orderNo)) throw new Error("訂單編號格式不符");
  if (!Number.isInteger(i.amount) || i.amount <= 0) throw new Error("金額必須是正整數");
  const threeDS = cfg.threeDS && !i.skip3DS && !i.redirect;
  const d = await call(cfg, "payment/pay-by-prime", {
    prime: i.prime, merchant_id: i.merchantId || cfg.merchantId, amount: i.amount, currency: "TWD",
    details: i.details.slice(0, 100), order_number: i.orderNo, bank_transaction_id: i.orderNo,
    cardholder: i.cardholder, three_domain_secure: threeDS,
    ...(threeDS || i.redirect ? { result_url: { frontend_redirect_url: i.frontendRedirectUrl, backend_notify_url: i.backendNotifyUrl } } : {}),
  });
  const card = (d.card_info ?? {}) as Record<string, unknown>;
  return {
    status: Number(d.status), msg: String(d.msg ?? ""), recTradeId: String(d.rec_trade_id ?? ""),
    paymentUrl: typeof d.payment_url === "string" && d.payment_url ? d.payment_url : null,
    amount: d.amount === undefined ? null : Number(d.amount), orderNumber: String(d.order_number ?? ""),
    acquirer: String(d.acquirer ?? ""), lastFour: typeof card.last_four === "string" ? card.last_four : null,
  };
}

/** Record API 一筆交易紀錄 */
export interface TradeRecord {
  rec_trade_id: string; order_number: string; bank_transaction_id: string; amount: number;
  record_status: number; bank_result_code?: string; bank_result_msg?: string; acquirer?: string; payment_method?: string;
  /** 已退款金額（部分或全額退款後才有） */
  refund_amount?: number;
  /** 交易時間（毫秒） */
  time?: number;
}

/**
 * Record API：列出一段時間內的所有交易（對帳用，自動翻頁，每頁 200 筆、最多 20 頁）。
 * 時間範圍最長 90 天，結束時間不可放未來時間。
 */
export async function listRecords(cfg: TappayConfig, startMs: number, endMs: number): Promise<TradeRecord[]> {
  const out: TradeRecord[] = [];
  for (let page = 0; page < 20; page++) {
    const d = await call(cfg, "transaction/query", {
      records_per_page: 200, page, filters: { time: { start_time: startMs, end_time: endMs } },
      order_by: { attribute: "time", is_descending: false },
    });
    const status = Number(d.status);
    if (status !== 0 && status !== 2) throw new Error(`TapPay 查詢失敗 ${status}：${String(d.msg ?? "")}`);
    const list = Array.isArray(d.trade_records) ? (d.trade_records as TradeRecord[]) : [];
    out.push(...list);
    if (status === 2 || list.length < 200) break;      // 2＝End of list（最後一頁）
  }
  return out;
}

/**
 * Record API：查一筆訂單的交易紀錄（filters.time 最長 90 天；查最近 30 天）。
 * 有 TapPay 交易編號（rec_trade_id，扣款時回傳）就用它查，TapPay 文件建議 3D 交易這樣確認；沒有才用訂單編號。
 * TapPay 回 status 2「End of list」表示最後一頁（不是錯誤），照樣讀回傳的交易紀錄；真的查不到時紀錄是空的。
 */
export async function queryByOrderNo(cfg: TappayConfig, orderNo: string, now = Date.now(), recTradeId?: string | null): Promise<{ status: number; msg: string; records: TradeRecord[] }> {
  // 時間範圍：最近 7 天到「現在」（毫秒）。結束時間不放未來時間：正式站實測帶未來時間時連交易編號都查不到。
  const time = { start_time: now - 7 * 86_400_000, end_time: now };
  const run = async (filters: Record<string, unknown>) => {
    const by = Object.keys(filters).join(",");
    let d: Record<string, unknown>;
    try {
      d = await call(cfg, "transaction/query", { records_per_page: 50, page: 0, filters: { ...filters, time } });
    } catch (e) {
      console.warn("[tappay query]", JSON.stringify({ orderNo, by, error: e instanceof Error ? e.message : String(e) }));
      throw e;
    }
    const status = Number(d.status);
    const list = Array.isArray(d.trade_records) ? (d.trade_records as TradeRecord[]) : [];
    const mine = list.filter((r) => r.order_number === orderNo);
    // 每次查詢記一行（不含卡號、金鑰），方便對帳與排查
    console.info("[tappay query]", JSON.stringify({
      orderNo, by, status, msg: d.msg, total: list.length, matched: mine.length,
      sample: list.slice(0, 3).map((r) => ({ order_number: r.order_number, rec_trade_id: r.rec_trade_id, record_status: r.record_status })),
    }));
    // status 2「End of list」＝已經是最後一頁，不是「查不到」：同一個回覆裡仍可能有這筆交易（12/19 正式站實測 total 1、record_status 0）
    if (status === 2) return { status: 0, msg: "End of list", records: mine };
    return { status, msg: String(d.msg ?? ""), records: mine };
  };
  if (recTradeId) {
    const r = await run({ rec_trade_id: recTradeId });
    if (r.status !== 0 || r.records.length) return r;
  }
  return run({ order_number: orderNo });
}

/** record_status：-1 ERROR、0 AUTH、1 OK、2 PARTIALREFUNDED、3 REFUNDED、4 PENDING、5 CANCEL */
export const RECORD_STATUS: Record<number, string> = { [-1]: "交易失敗", 0: "已授權", 1: "付款成功", 2: "部分退款", 3: "已退款", 4: "處理中", 5: "已取消" };

/**
 * 一筆訂單在 TapPay 的結果 → 訂單狀態。授權成功（0、1）以及之後才退款的（2、3）都算「已付款」（退款另外處理）。
 * 同一訂單有多筆（例如第一次失敗、再試成功）時，有任何一筆成功就算成功。
 */
export function mapRecords(records: TradeRecord[], expected: { orderNo: string; amount: number }): OrderOutcome | null {
  const mine = records.filter((r) => r.order_number === expected.orderNo);
  if (mine.length === 0) return null;
  const ok = mine.find((r) => [0, 1, 2, 3].includes(Number(r.record_status)));
  if (ok) {
    if (Number(ok.amount) !== expected.amount) throw new Error(`金額不符：TapPay ${ok.amount}，訂單 ${expected.amount}`);
    return { kind: "paid", tradeNo: ok.rec_trade_id, amount: expected.amount, paymentType: paymentTypeOf(ok.payment_method) };
  }
  if (mine.some((r) => Number(r.record_status) === 4)) return { kind: "unknown", reason: RECORD_STATUS[4], retryAfterMin: 2 };
  const last = mine[mine.length - 1];
  return { kind: "failed", reason: last.bank_result_msg || RECORD_STATUS[Number(last.record_status)] || "付款失敗" };
}

/** Record API 的 payment_method → 付款方式名稱（記在訂單上，後台與對帳看得到） */
export function paymentTypeOf(pm?: string): string {
  const k = (pm ?? "").toLowerCase();
  if (k.includes("apple")) return "Apple Pay";
  if (k.includes("google")) return "Google Pay";
  if (k.includes("line")) return "LINE Pay";
  if (k.includes("jko")) return "街口支付";
  return "信用卡";
}

/** Refund API：全額退款不帶 amount；部分退款帶金額。 */
export async function refund(cfg: TappayConfig, recTradeId: string, amount?: number) {
  const d = await call(cfg, "transaction/refund", { rec_trade_id: recTradeId, ...(amount ? { amount } : {}) });
  return { status: Number(d.status), msg: String(d.msg ?? ""), refundId: String(d.refund_id ?? "") };
}

/** 存進 payment_transactions.raw_payload 前只留這些欄位（不存卡號、card_secret 等） */
const KEEP = ["status", "msg", "rec_trade_id", "order_number", "bank_transaction_id", "amount", "record_status", "auth_code",
  "acquirer", "bank_result_code", "bank_result_msg", "transaction_time_millis", "payment_method"];
export function maskTappayRaw(d: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(d).filter(([k]) => KEEP.includes(k)));
}

/** 車主看得懂的失敗原因（Pay by Prime 常見狀態碼） */
export function friendlyError(status: number, msg: string): string {
  switch (status) {
    case 91: case 121: case 503: return "付款逾時，請重新輸入卡片資料。";
    case 10003: case 41: return "卡片無法使用，請改用其他卡片，或聯絡發卡銀行。";
    case 10004: case 421: case 422: return "銀行回應逾時，請稍候再試；若已扣款請勿重複付款。";
    case 10006: case 6001: return "這筆付款已送出，請勿重複付款。";
    default: return `付款失敗（${status}${msg ? `：${msg}` : ""}），請改用其他卡片或稍後再試。`;
  }
}
