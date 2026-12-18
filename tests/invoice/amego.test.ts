import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { AMEGO_TEST, ManualInvoice, amegoPost, amegoSign, buildF0401 } from "../../src/lib/einvoice/amego";

const base = { orderNo: "PDTEST0001", amount: 60, plate: "ABC-1234" };

test("簽章：md5(data + time + App Key)", () => {
  assert.equal(amegoSign("{}", 1700000000, "k"), createHash("md5").update("{}1700000000k").digest("hex"));
});

test("手機條碼：3J0002、一般發票稅額 0", () => {
  const d = buildF0401({ ...base, choice: { kind: "mobile", barcode: "/ABC+123" } });
  assert.equal(d.CarrierType, "3J0002");
  assert.equal(d.CarrierId1, "/ABC+123");
  assert.equal(d.BuyerIdentifier, "0000000000");
  assert.equal(d.TaxAmount, 0);
  assert.equal(d.SalesAmount, 60);
  assert.equal(d.TotalAmount, 60);
  assert.equal(d.ProductItem[0].Remark, "ABC-1234");
});

test("Email：光貿會員載具＋寄通知信", () => {
  const d = buildF0401({ ...base, choice: { kind: "email", email: "a@b.co" } });
  assert.equal(d.CarrierType, "amego");
  assert.equal(d.CarrierId1, "a@b.co");
  assert.equal(d.BuyerEmailAddress, "a@b.co");
});

test("捐贈：NPOBAN、沒有載具", () => {
  const d = buildF0401({ ...base, choice: { kind: "donate", loveCode: "919" } });
  assert.equal(d.NPOBAN, "919");
  assert.equal(d.CarrierType, "");
});

test("打統編：分拆 5% 稅額（含稅 180 → 銷售額 171、稅 9）", () => {
  const d = buildF0401({ ...base, amount: 180, choice: { kind: "company", taxId: "62171653", title: "車格跳動有限公司", email: "a@b.co" } });
  assert.equal(d.BuyerIdentifier, "62171653");
  assert.equal(d.BuyerName, "車格跳動有限公司");
  assert.equal(d.TaxAmount, 9);
  assert.equal(d.SalesAmount, 171);
  assert.equal(d.TotalAmount, 180);
  assert.equal(d.SalesAmount + d.TaxAmount, d.TotalAmount);
});

test("舊版會員載具、紙本：只能人工開立", () => {
  assert.throws(() => buildF0401({ ...base, choice: { kind: "member" } }), ManualInvoice);
  assert.throws(() => buildF0401({ ...base, choice: { kind: "paper" } }), ManualInvoice);
});

test("送出格式：x-www-form-urlencoded，invoice/data/time/sign", async () => {
  let got: { url: string; init: RequestInit } | null = null;
  const fake = (async (url: string, init: RequestInit) => {
    got = { url, init };
    return new Response(JSON.stringify({ code: 0, msg: "", invoice_number: "AB12345678" }), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await amegoPost(AMEGO_TEST, "/json/f0401", { OrderId: "X" }, fake, 1700000000000);
  assert.equal(r.code, 0);
  assert.equal(got!.url, "https://invoice-api.amego.tw/json/f0401");
  assert.equal((got!.init.headers as Record<string, string>)["content-type"], "application/x-www-form-urlencoded");
  const p = new URLSearchParams(String(got!.init.body));
  assert.equal(p.get("invoice"), "12345678");
  assert.equal(p.get("data"), '{"OrderId":"X"}');
  assert.equal(p.get("time"), "1700000000");
  assert.equal(p.get("sign"), amegoSign('{"OrderId":"X"}', 1700000000, AMEGO_TEST.appKey));
});
