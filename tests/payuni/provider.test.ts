// 付款介面：PAYMENT_PROVIDER 選金流、已建立訂單用建立時那一家、統一金流實作的基本行為（不需資料庫）
import assert from "node:assert/strict";
import { test } from "node:test";
import { activeProvider, providerById } from "../../src/lib/payments/provider";
import { maskPayuniRaw } from "../../src/lib/payments/payuni/provider";

test("沒設定 PAYMENT_PROVIDER 時用統一金流；不認得的名稱直接報錯", () => {
  assert.equal(activeProvider({}).id, "payuni");
  assert.equal(activeProvider({ PAYMENT_PROVIDER: " PayUNi " }).id, "payuni");
  assert.throws(() => activeProvider({ PAYMENT_PROVIDER: "foo" }), /PAYMENT_PROVIDER 設定錯誤/);
  assert.equal(providerById("payuni")?.id, "payuni");
  assert.equal(providerById("foo"), null);
  assert.equal(providerById("__proto__"), null);
});

test("統一金流：商店設定、測試區判斷、付款方式、表單", () => {
  const saved = { ...process.env };
  try {
    process.env.PAYUNI_MER_ID = "S01TEST"; process.env.PAYUNI_HASH_KEY = "1".repeat(32); process.env.PAYUNI_HASH_IV = "2".repeat(16);
    delete process.env.PAYUNI_ENV; delete process.env.PAYUNI_METHODS;
    const p = activeProvider({});
    assert.deepEqual(p.account("TXG001"), { env: "sandbox", merchantNo: "S01TEST", credentialsRef: "env:PAYUNI_*" });
    assert.equal(p.isSandbox(), true);
    assert.deepEqual(p.methodLabels(), ["信用卡", "Apple Pay", "Google Pay"]);
    const next = p.startCheckout({ orderNo: "PDTEST0001", amount: 30, siteCode: "TXG001", siteName: "台中南屯停車場", plateDisplay: "ABC-1234", origin: "https://pay.example", expireSec: 600 });
    assert.equal(next.kind, "form");
    assert.equal(next.form.action, "https://sandbox-api.payuni.com.tw/api/upp");
    assert.ok(next.form.fields.EncryptInfo && next.form.fields.HashInfo);
    delete process.env.PAYUNI_MER_ID;
    assert.equal(p.account("TXG001"), null);
  } finally { process.env = saved; }
});

test("存進資料庫的統一金流資料只留必要欄位", () => {
  assert.deepEqual(maskPayuniRaw({ Status: "SUCCESS", TradeNo: "1", Card6No: "414763", Card4No: "0001", Extra: "x" }), { Status: "SUCCESS", TradeNo: "1" });
});
