import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMobileBarcode, interpretBarcodeReply } from "../../src/lib/einvoice/barcodeCheck";

test("光貿回覆對應：0 存在；條碼不存在才擋；系統／簽名錯誤放行", () => {
  assert.equal(interpretBarcodeReply({ code: 0, msg: "" }), "ok");
  assert.equal(interpretBarcodeReply({ code: 1, msg: "手機條碼不存在" }), "not_found");
  assert.equal(interpretBarcodeReply({ code: 1, msg: "查無此手機條碼" }), "not_found");
  assert.equal(interpretBarcodeReply({ code: 16, msg: "簽名錯誤" }), "unknown");
  assert.equal(interpretBarcodeReply({ code: 9, msg: "財政部系統維護中" }), "unknown");
  assert.equal(interpretBarcodeReply({ code: 5, msg: "其他" }), "unknown");
});

test("光貿連不上 → unknown（照常付款）；送出 barCode 欄位", async () => {
  let sent = "";
  const down = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
  assert.equal(await checkMobileBarcode("/AAA+111", down), "unknown");
  const ok = (async (_u: unknown, init?: RequestInit) => {
    sent = String(init?.body);
    return new Response(JSON.stringify({ code: 0, msg: "" }), { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(await checkMobileBarcode("/abc+123", ok), "ok");
  assert.match(decodeURIComponent(sent), /"barCode":"\/ABC\+123"/);
  assert.equal(await checkMobileBarcode("ABC1234", ok), "not_found");
});
