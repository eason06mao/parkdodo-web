// npm run test:tappay — TapPay 設定、交易紀錄對應、錯誤訊息、付款介面（不需資料庫）
import assert from "node:assert/strict";
import { test } from "node:test";
import { friendlyError, loadTappayConfig, loadWalletConfig, mapRecords, maskTappayRaw, merchantFor, paymentTypeOf, type TradeRecord } from "../../src/lib/payments/tappay/client";
import { activeProvider } from "../../src/lib/payments/provider";

const base = { TAPPAY_PARTNER_KEY: "partner_x", TAPPAY_MERCHANT_ID: "62171653_CTBC", TAPPAY_APP_ID: "12345", TAPPAY_APP_KEY: "app_x" };

test("設定：少一項就是未開通；每站可有自己的商家；3D 預設開", () => {
  assert.equal(loadTappayConfig({}), null);
  assert.equal(loadTappayConfig({ ...base, TAPPAY_APP_KEY: "" }), null);
  const c = loadTappayConfig({ ...base, TAPPAY_MERCHANT_ID_TXG002: "62171653_ESUN" }, "TXG002")!;
  assert.equal(c.merchantId, "62171653_ESUN");
  assert.equal(c.env, "sandbox");
  assert.equal(c.threeDS, true);
  assert.equal(loadTappayConfig(base, "TXG001")!.merchantId, "62171653_CTBC");
  assert.equal(loadTappayConfig({ ...base, TAPPAY_3DS: "off", TAPPAY_ENV: "production" })!.threeDS, false);
  assert.equal(loadTappayConfig({ ...base, TAPPAY_ENV: "production" })!.env, "production");
  assert.throws(() => loadTappayConfig({ ...base, TAPPAY_APP_ID: "abc" }), /數字/);
});

const rec = (o: Partial<TradeRecord>): TradeRecord =>
  ({ rec_trade_id: "D1", order_number: "PDTEST00001", bank_transaction_id: "PDTEST00001", amount: 60, record_status: 1, ...o });

test("交易紀錄 → 訂單狀態", () => {
  const exp = { orderNo: "PDTEST00001", amount: 60 };
  assert.equal(mapRecords([], exp), null);
  assert.deepEqual(mapRecords([rec({})], exp), { kind: "paid", tradeNo: "D1", amount: 60, paymentType: "信用卡" });
  assert.equal(mapRecords([rec({ record_status: 0 })], exp)?.kind, "paid");      // 已授權
  assert.equal(mapRecords([rec({ record_status: 3 })], exp)?.kind, "paid");      // 付款後才退款
  assert.equal(mapRecords([rec({ record_status: 4 })], exp)?.kind, "unknown");   // 處理中
  assert.equal(mapRecords([rec({ record_status: -1, bank_result_msg: "拒絕交易" })], exp)?.kind, "failed");
  assert.equal(mapRecords([rec({ record_status: -1, rec_trade_id: "D0" }), rec({ record_status: 1, rec_trade_id: "D2" })], exp)?.kind, "paid");
  assert.equal(mapRecords([rec({ order_number: "PDOTHER0001" })], exp), null);    // 別張訂單不算
  assert.throws(() => mapRecords([rec({ amount: 30 })], exp), /金額不符/);
});

test("車主看得懂的錯誤；存資料庫不留卡片資料", () => {
  assert.match(friendlyError(10003, "x"), /改用其他卡片/);
  assert.match(friendlyError(91, ""), /逾時/);
  assert.deepEqual(maskTappayRaw({ status: 0, rec_trade_id: "D1", card_secret: { card_key: "k" }, card_info: { last_four: "4242" } }), { status: 0, rec_trade_id: "D1" });
});

test("付款介面：PAYMENT_PROVIDER=tappay 時繳費頁用刷卡欄位，並有 TapPay 告知文字", () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, base); delete process.env.TAPPAY_ENV;
    const p = activeProvider({ PAYMENT_PROVIDER: "tappay" });
    assert.equal(p.id, "tappay");
    assert.match(p.notice ?? "", /TapPay/);
    assert.match(p.notice ?? "", /不會留下您的信用卡資料/);
    assert.equal(p.isSandbox(), true);
    assert.deepEqual(p.account("TXG001"), { env: "sandbox", merchantNo: "62171653_CTBC", credentialsRef: "env:TAPPAY_*" });
    const next = p.startCheckout({ orderNo: "PDTEST00001", amount: 60, siteCode: "TXG001", siteName: "台中南屯停車場", plateDisplay: "ABC-1234", origin: "https://pay.example", expireSec: 600 });
    assert.equal(next.kind, "tappay_card");
    if (next.kind !== "tappay_card") return;
    assert.deepEqual(next.tappay, { appId: 12345, appKey: "app_x", serverType: "sandbox", sdkUrl: "https://js.tappaysdk.com/sdk/tpdirect/v5.19.1", merchantName: "車格跳動有限公司" });   // 沒開錢包：只有信用卡
    assert.ok(!JSON.stringify(next).includes("partner_x"), "Partner Key 不可出現在給網頁的資料");
  } finally { process.env = saved; }
});

test("手機錢包：設定完整才開；正式環境 Google Pay 要有商家 ID；錢包可用專用商家", () => {
  assert.deepEqual(loadWalletConfig({}), { merchantName: "車格跳動有限公司" });
  const w = loadWalletConfig({ TAPPAY_WALLETS: "applepay, googlepay", TAPPAY_APPLE_MERCHANT_ID: "merchant.tw.parkdodo" });
  assert.deepEqual(w.applePay, { merchantIdentifier: "merchant.tw.parkdodo" });
  assert.deepEqual(w.googlePay, { googleMerchantId: null });
  assert.equal(loadWalletConfig({ TAPPAY_WALLETS: "applepay", TAPPAY_APPLE_MERCHANT_ID: "bad id" }).applePay, undefined);
  assert.equal(loadWalletConfig({ TAPPAY_WALLETS: "googlepay", TAPPAY_ENV: "production" }).googlePay, undefined);
  assert.deepEqual(loadWalletConfig({ TAPPAY_WALLETS: "googlepay", TAPPAY_ENV: "production", TAPPAY_GOOGLE_MERCHANT_ID: "BCR2DN" }).googlePay, { googleMerchantId: "BCR2DN" });
  const cfg = loadTappayConfig(base)!;
  assert.equal(merchantFor(cfg, "card", { TAPPAY_MERCHANT_ID_APPLEPAY: "X" }), "62171653_CTBC");
  assert.equal(merchantFor(cfg, "applepay", { TAPPAY_MERCHANT_ID_APPLEPAY: "X" }), "X");
  assert.equal(merchantFor(cfg, "googlepay", {}), "62171653_CTBC");
  assert.equal(paymentTypeOf("apple_pay"), "Apple Pay");
  assert.equal(paymentTypeOf("google_pay"), "Google Pay");
  assert.equal(paymentTypeOf("credit_card"), "信用卡");
});
