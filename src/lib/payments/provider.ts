// 付款介面：停車繳費流程（報價、訂單、入帳、出場授權、發票）跟「哪一家金流」分開。
// 每家金流實作 PaymentProvider；用環境變數 PAYMENT_PROVIDER 選目前用哪一家（預設 payuni）。
// 新訂單用目前選定的金流；已建立的訂單一律用「建立時那一家」查詢與入帳（payment_provider_accounts.provider）。
import { payuniProvider } from "./payuni/provider";
import { tappayProvider } from "./tappay/provider";

export type ProviderId = "payuni" | "tappay";

/** 金流回覆對應到訂單狀態。只有「確定」的結果才給 paid／failed，其餘一律 unknown，稍後再查。 */
export type OrderOutcome =
  | { kind: "paid"; tradeNo: string; amount: number; paymentType: string }
  | { kind: "failed"; reason: string }
  | { kind: "pending"; reason: string }                        // 已建立但還沒付款
  | { kind: "unknown"; reason: string; retryAfterMin: number }; // 處理中、待確認：之後再查

/** 金流商店帳號（寫進 payment_provider_accounts；金鑰只存參照名稱，不存值） */
export interface ProviderAccount { env: "sandbox" | "production"; merchantNo: string; credentialsRef: string }

export interface CheckoutInput {
  orderNo: string; amount: number; siteCode: string; siteName: string; plateDisplay: string;
  /** 網站網址（https://pay.parkdodo.tw），用來組導回與通知網址 */
  origin: string;
  /** 付款頁有效秒數，配合報價有效期 */
  expireSec: number;
}

/** 建立訂單後，繳費頁下一步要做什麼 */
export type CheckoutNext =
  /** 瀏覽器把表單 POST 到金流的付款頁（統一金流） */
  | { kind: "form"; form: { action: string; fields: Record<string, string> } }
  /** 在繳費頁顯示 TapPay 刷卡欄位，取得 prime 後送到 /api/pay/tappay/charge（App ID／App Key 是公開的前端金鑰） */
  | { kind: "tappay_card"; tappay: {
      appId: number; appKey: string; serverType: "sandbox" | "production"; sdkUrl: string;
      /** 有開通的手機錢包（裝置支援才會顯示按鈕） */
      applePay?: { merchantIdentifier: string }; googlePay?: { googleMerchantId: string | null }; merchantName?: string;
    } };

/** 查詢一筆交易：outcome＋要存進 payment_transactions 的資料（已去掉敏感欄位） */
export interface QueryResult { outcome: OrderOutcome; raw: Record<string, unknown> }

export interface PaymentProvider {
  id: ProviderId;
  /** 繳費頁上顯示的名稱，例：「統一金流 PAYUNi」 */
  label: string;
  /** 付款頁必須出現的告知文字（例如 TapPay 要求的金流與資料保護說明）；沒有就省略 */
  notice?: string;
  /** 這個站點的商店設定；沒設定回傳 null（繳費頁顯示「線上付款還沒開通」） */
  account(siteCode: string): ProviderAccount | null;
  /** 是否為測試區（繳費頁顯示「不會真的扣款」） */
  isSandbox(): boolean;
  /** 繳費頁列出的付款方式名稱 */
  methodLabels(): string[];
  startCheckout(input: CheckoutInput): CheckoutNext;
  /**
   * 向金流查詢一筆訂單。查無交易（付款頁沒建立、車主沒付）回傳 null；
   * 連線失敗或資料不符（例如金額不一致）丟出錯誤，呼叫端要「維持擋下」，不可當成沒付款。
   */
  query(siteCode: string, orderNo: string, amount: number): Promise<QueryResult | null>;
}

const PROVIDERS: Record<ProviderId, PaymentProvider> = { payuni: payuniProvider, tappay: tappayProvider };

export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(PROVIDERS, v);
}

/** 新訂單使用的金流：PAYMENT_PROVIDER（不認得的值視為設定錯誤，直接報錯，避免默默用錯家） */
export function activeProvider(env: Record<string, string | undefined> = process.env): PaymentProvider {
  const v = (env.PAYMENT_PROVIDER ?? "payuni").trim().toLowerCase() || "payuni";
  if (!isProviderId(v)) throw new Error(`PAYMENT_PROVIDER 設定錯誤：${v}（可用：${Object.keys(PROVIDERS).join("、")}）`);
  return PROVIDERS[v];
}

/** 已建立的訂單：用建立時那一家 */
export function providerById(id: string): PaymentProvider | null {
  return isProviderId(id) ? PROVIDERS[id] : null;
}
