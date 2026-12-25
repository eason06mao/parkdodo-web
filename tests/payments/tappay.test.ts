// npm run test:payments — TapPay 停車繳費：建立訂單 → 刷卡扣款（非 3D／3D）→ 通知與查詢入帳 → 出口放行（需要 DATABASE_URL）
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.DATABASE_URL;
const skip = !url && "未設定 DATABASE_URL";

process.env.PAYMENT_PROVIDER = "tappay";
Object.assign(process.env, { TAPPAY_PARTNER_KEY: "partner_test", TAPPAY_MERCHANT_ID: "62171653_CTBC", TAPPAY_APP_ID: "12345", TAPPAY_APP_KEY: "app_test" });
delete process.env.TAPPAY_ENV;

// 模擬 TapPay：依 prime 決定 pay-by-prime 結果；Record 查詢回傳 records[order]
const records: Record<string, unknown[]> = {};
const calls: { path: string; body: Record<string, unknown>; key: string | null }[] = [];
let queryDown = false;   // 模擬 TapPay 查詢失敗
const nativeFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input);
  if (!u.includes("tappaysdk.com")) return nativeFetch(input, init);
  const body = JSON.parse(String(init?.body ?? "{}"));
  calls.push({ path: u, body, key: new Headers(init?.headers).get("x-api-key") });
  if (u.endsWith("/payment/pay-by-prime")) {
    const p = String(body.prime);
    if (p === "prime_decline") return Response.json({ status: 10003, msg: "Card Error", order_number: body.order_number });
    if (p === "prime_timeout") return Response.json({ status: 10004, msg: "Bank timeout", order_number: body.order_number });
    if (p === "prime_app") return Response.json({ status: 0, msg: "Success", rec_trade_id: "DAPP", order_number: body.order_number, amount: body.amount, payment_url: "https://sandbox-redirect.tappaysdk.com/app/xyz" });
    if (p === "prime_3ds") return Response.json({ status: 0, msg: "Success", rec_trade_id: "D3DS", order_number: body.order_number, amount: body.amount, payment_url: "https://sandbox.tappaysdk.com/3ds/xyz" });
    return Response.json({ status: 0, msg: "Success", rec_trade_id: "DOK1", order_number: body.order_number, amount: body.amount, acquirer: "TW_CTBC", card_info: { last_four: "4242" } });
  }
  if (u.endsWith("/transaction/query")) {
    if (queryDown) return Response.json({ status: 10002, msg: "IP mismatch" });
    // 跟真的 TapPay 一樣：只有一頁時回 status 2「End of list」，查得到也一樣（12/19 正式站實測）；可用 rec_trade_id 或 order_number 查
    const f = body.filters;
    const list = f.rec_trade_id
      ? Object.values(records).flat().filter((r) => (r as { rec_trade_id: string }).rec_trade_id === f.rec_trade_id)
      : records[f.order_number] ?? [];
    return Response.json({ status: 2, msg: "End of list", trade_records: list });
  }
  return Response.json({ status: 915, msg: "?" });
}) as typeof fetch;

const SITE = "00000000-0000-4000-8000-000000000201"; // 台中南屯停車場 TXG001
const ORG = "00000000-0000-4000-8000-000000000001";
const plates = ["A", "B", "C", "D", "E", "F", "G"].map((x) => `TP${x}${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`);

async function db() { return (await import("../../src/lib/db")).pool(); }
async function newOrder(plate: string, minutesAgo = 100) {
  await (await db()).query(
    `INSERT INTO parking_sessions (site_id, org_id, plate_no, session_type, entry_at, fee_rate_version_id)
     VALUES ($1, $2, $3, 'transient', now() - make_interval(mins => $4), '00000000-0000-4000-8000-000000000501')`, [SITE, ORG, plate, minutesAgo]);
  const pay = await import("../../src/lib/payments/parking");
  const q = await pay.quoteByPlate("TXG001", plate);
  assert.equal(q.kind, "pay");
  if (q.kind !== "pay") throw new Error("not pay");
  const co = await pay.checkout({ quoteId: q.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pay.example" });
  return { co, amount: q.amount };
}

after(async () => {
  globalThis.fetch = nativeFetch;
  if (!url) return;
  const p = await db();
  for (const pl of plates) {
    const s = (await p.query("SELECT id FROM parking_sessions WHERE plate_no = $1", [pl])).rows.map((r) => r.id);
    if (!s.length) continue;
    await p.query("DELETE FROM invoice_records WHERE payment_order_id IN (SELECT id FROM payment_orders WHERE session_id = ANY($1))", [s]);
    await p.query("DELETE FROM exit_authorizations WHERE session_id = ANY($1)", [s]);
    await p.query("DELETE FROM payment_transactions WHERE payment_order_id IN (SELECT id FROM payment_orders WHERE session_id = ANY($1))", [s]);
    await p.query("DELETE FROM payment_orders WHERE session_id = ANY($1)", [s]);
    await p.query("DELETE FROM parking_fee_quotes WHERE session_id = ANY($1)", [s]);
    await p.query("DELETE FROM parking_sessions WHERE id = ANY($1)", [s]);
  }
  await p.end();
});

test("非 3D：刷卡成功 → 入帳 → 出口放行；同一筆不能再扣一次", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const { exitDecision } = await import("../../src/lib/edge/service");
  process.env.TAPPAY_3DS = "off";
  try {
    const { co, amount } = await newOrder(plates[0]);
    assert.equal(co.provider, "tappay");
    assert.equal(co.kind, "tappay_card");
    const acc = (await (await db()).query(
      "SELECT pa.provider FROM payment_orders o JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id WHERE o.order_no = $1", [co.orderNo])).rows[0];
    assert.equal(acc.provider, "tappay");

    const r = await chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example" });
    assert.deepEqual(r, { next: "result", orderNo: co.orderNo });
    const sent = calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).at(-1)!;
    assert.equal(sent.path, "https://sandbox.tappaysdk.com/tpc/payment/pay-by-prime");
    assert.equal(sent.key, "partner_test");
    assert.equal(sent.body.amount, amount);
    assert.equal(sent.body.order_number, co.orderNo);
    assert.equal(sent.body.bank_transaction_id, co.orderNo);
    assert.equal(sent.body.three_domain_secure, false);
    assert.equal(sent.body.merchant_id, "62171653_CTBC");

    const o = await pay.getOrder(co.orderNo);
    assert.equal(o?.status, "paid");
    assert.ok(o?.exitUntil);
    const gw = { id: "gw", siteId: SITE, siteCode: "TXG001", orgId: ORG, configVersion: 1 };
    const exit = await exitDecision(await db(), gw, { laneCode: "OUT-1", plate: plates[0] });
    assert.equal(exit.decision?.action, "open");

    const again = await chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example" });
    assert.equal(again.next, "result");   // 已付款：不再送扣款
    assert.equal(calls.filter((c) => c.path.endsWith("/payment/pay-by-prime") && c.body.order_number === co.orderNo).length, 1);
  } finally { delete process.env.TAPPAY_3DS; }
});

test("3D：導到銀行頁 → 通知（不信內容，查詢確認）→ 入帳", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder, handleNotify } = await import("../../src/lib/payments/tappay/charge");
  const { POST: notifyRoute } = await import("../../src/app/api/payments/tappay/notify/route");
  const { co, amount } = await newOrder(plates[1]);
  const r = await chargeOrder({ orderNo: co.orderNo, prime: "prime_3ds", origin: "https://pay.example" });
  assert.deepEqual(r, { next: "redirect", orderNo: co.orderNo, url: "https://sandbox.tappaysdk.com/3ds/xyz" });
  const sent = calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).at(-1)!;
  assert.equal(sent.body.three_domain_secure, true);
  assert.deepEqual(sent.body.result_url, {
    frontend_redirect_url: `https://pay.example/api/payments/tappay/return?order=${co.orderNo}`,
    backend_notify_url: "https://pay.example/api/payments/tappay/notify",
  });
  assert.equal((await pay.getOrder(co.orderNo))?.status, "pending");

  // 偽造的成功通知：TapPay 查不到這筆 → 不入帳
  assert.equal(await handleNotify({ order_number: co.orderNo, status: 0, amount }), "ok");
  assert.equal((await pay.getOrder(co.orderNo))?.status, "pending");
  // 不認得的訂單
  assert.equal(await handleNotify({ order_number: "PDNOTEXIST1" }), "unknown_order");

  // 查詢有成功紀錄 → 通知後入帳；重送只處理一次
  records[co.orderNo] = [{ rec_trade_id: "D3DS", order_number: co.orderNo, bank_transaction_id: co.orderNo, amount, record_status: 1 }];
  const res = await notifyRoute(new Request("https://pay.example/api/payments/tappay/notify", { method: "POST", body: JSON.stringify({ order_number: co.orderNo, rec_trade_id: "D3DS", status: 0 }) }));
  assert.equal(res.status, 200);
  assert.equal((await pay.getOrder(co.orderNo))?.status, "paid");
  await handleNotify({ order_number: co.orderNo });
  const n = (await (await db()).query(
    "SELECT count(*)::int AS n FROM exit_authorizations e JOIN payment_orders o ON o.id = e.payment_order_id WHERE o.order_no = $1", [co.orderNo])).rows[0].n;
  assert.equal(n, 1);
});

test("卡片被拒 → 訂單失敗、告訴車主原因；銀行逾時 → 確認中，結果頁查詢補齊", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const a = await newOrder(plates[2]);
  await assert.rejects(() => chargeOrder({ orderNo: a.co.orderNo, prime: "prime_decline", origin: "https://pay.example" }), /改用其他卡片/);
  const fa = await pay.getOrder(a.co.orderNo);
  assert.equal(fa?.status, "failed");
  assert.match(fa?.failReason ?? "", /改用其他卡片/);

  const b = await newOrder(plates[3]);
  const r = await chargeOrder({ orderNo: b.co.orderNo, prime: "prime_timeout", origin: "https://pay.example" });
  assert.equal(r.next, "result");
  assert.equal((await pay.getOrder(b.co.orderNo))?.status, "unknown");
  await assert.rejects(() => chargeOrder({ orderNo: b.co.orderNo, prime: "prime_ok", origin: "https://pay.example" }), /付款時間已過|確認中/);
  records[b.co.orderNo] = [{ rec_trade_id: "DLATE", order_number: b.co.orderNo, bank_transaction_id: b.co.orderNo, amount: b.amount, record_status: 1 }];
  const after = await pay.refreshOrder(b.co.orderNo);
  assert.equal(after?.status, "paid");
});

test("3D：查詢查不到（TapPay 回 2 End of list）不算錯誤；用扣款時記下的交易編號查到後入帳", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const plate = `TPR${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
  plates.push(plate);   // 測試結束一起清掉
  const { co, amount } = await newOrder(plate, 120);
  const r = await chargeOrder({ orderNo: co.orderNo, prime: "prime_3ds", origin: "https://pay.example" });
  assert.equal(r.next, "redirect");
  const saved = (await (await db()).query(
    "SELECT t.provider_txn_id FROM payment_transactions t JOIN payment_orders o ON o.id = t.payment_order_id WHERE o.order_no = $1 AND t.kind = 'create' AND t.result_status = 'charging'", [co.orderNo])).rows[0];
  assert.equal(saved.provider_txn_id, "D3DS");
  // 還查不到：不丟錯，維持確認中
  const before = calls.length;
  assert.equal((await pay.refreshOrder(co.orderNo))?.status, "pending");
  const q = calls.slice(before).filter((c) => c.path.endsWith("/transaction/query"));
  assert.equal((q[0].body.filters as { rec_trade_id?: string }).rec_trade_id, "D3DS");
  // TapPay 有紀錄了（用交易編號查得到）→ 入帳
  records["other-key"] = [{ rec_trade_id: "D3DS", order_number: co.orderNo, bank_transaction_id: co.orderNo, amount, record_status: 1 }];
  assert.equal((await pay.refreshOrder(co.orderNo))?.status, "paid");
  delete records["other-key"];
});

test("Apple Pay：不走 3D、可用錢包專用商家、記為 Apple Pay；沒開通的錢包不能用", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const { co } = await newOrder(plates[4]);
  // 還沒開通：拒絕，訂單不受影響
  await assert.rejects(chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example", method: "applepay" }), /尚未開通/);
  Object.assign(process.env, { TAPPAY_WALLETS: "applepay,googlepay", TAPPAY_APPLE_MERCHANT_ID: "merchant.tw.parkdodo", TAPPAY_MERCHANT_ID_APPLEPAY: "62171653_CTBC_AP" });
  try {
    const r = await chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example", method: "applepay" });
    assert.deepEqual(r, { next: "result", orderNo: co.orderNo });
    const sent = calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).at(-1)!;
    assert.equal(sent.body.three_domain_secure, false);   // 3D 預設開，但錢包不走 3D
    assert.equal(sent.body.result_url, undefined);
    assert.equal(sent.body.merchant_id, "62171653_CTBC_AP");
    const o = await pay.getOrder(co.orderNo);
    assert.equal(o?.status, "paid");
    const m = (await (await db()).query("SELECT method FROM payment_orders WHERE order_no = $1", [co.orderNo])).rows[0];
    assert.equal(m.method, "Apple Pay");
  } finally {
    for (const k of ["TAPPAY_WALLETS", "TAPPAY_APPLE_MERCHANT_ID", "TAPPAY_MERCHANT_ID_APPLEPAY"]) delete process.env[k];
  }
});

test("錢包和信用卡共用商家：照信用卡的 3D 規定（不能把一般卡片標成 Apple Pay 跳過 3D）", { skip }, async () => {
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const plate = `TPW${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
  plates.push(plate);
  const { co } = await newOrder(plate);
  Object.assign(process.env, { TAPPAY_WALLETS: "applepay", TAPPAY_APPLE_MERCHANT_ID: "merchant.tw.parkdodo" });
  try {
    const r = await chargeOrder({ orderNo: co.orderNo, prime: "prime_3ds", origin: "https://pay.example", method: "applepay" });
    assert.equal(r.next, "redirect");
    const sent = calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).at(-1)!;
    assert.equal(sent.body.three_domain_secure, true);
    assert.equal(sent.body.merchant_id, "62171653_CTBC");
  } finally {
    for (const k of ["TAPPAY_WALLETS", "TAPPAY_APPLE_MERCHANT_ID"]) delete process.env[k];
  }
});

test("LINE Pay／街口：要有專用商家；帶 result_url、不走 3D，導到 App；通知後查詢入帳並記付款方式", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder, handleNotify } = await import("../../src/lib/payments/tappay/charge");
  const { loadWalletConfig } = await import("../../src/lib/payments/tappay/client");
  const plate = `TPL${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
  plates.push(plate);
  const { co, amount } = await newOrder(plate);
  // 只開了 TAPPAY_WALLETS、沒設專用商家：不顯示、也不能付
  process.env.TAPPAY_WALLETS = "linepay,jkopay";
  assert.equal(loadWalletConfig(process.env).linePay, undefined);
  await assert.rejects(chargeOrder({ orderNo: co.orderNo, prime: "prime_app", origin: "https://pay.example", method: "linepay" }), /尚未開通/);
  Object.assign(process.env, { TAPPAY_MERCHANT_ID_LINEPAY: "62171653_LINEPAY", TAPPAY_MERCHANT_ID_JKOPAY: "62171653_JKOPAY" });
  try {
    const w = loadWalletConfig(process.env);
    assert.equal(w.linePay, true);
    assert.equal(w.jkoPay, true);
    const r = await chargeOrder({ orderNo: co.orderNo, prime: "prime_app", origin: "https://pay.example", method: "linepay" });
    assert.deepEqual(r, { next: "redirect", orderNo: co.orderNo, url: "https://sandbox-redirect.tappaysdk.com/app/xyz" });
    const sent = calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).at(-1)!;
    assert.equal(sent.body.merchant_id, "62171653_LINEPAY");
    assert.equal(sent.body.three_domain_secure, false);
    assert.deepEqual(sent.body.result_url, {
      frontend_redirect_url: `https://pay.example/api/payments/tappay/return?order=${co.orderNo}`,
      backend_notify_url: "https://pay.example/api/payments/tappay/notify",
    });
    assert.equal((await pay.getOrder(co.orderNo))?.status, "pending", "還沒付款完成");
    // 車主在 LINE Pay 付完 → TapPay 通知 → 我們查詢確認才入帳
    records[co.orderNo] = [{ rec_trade_id: "DAPP", order_number: co.orderNo, bank_transaction_id: co.orderNo, amount, record_status: 0, payment_method: "line_pay" }];
    await handleNotify({ order_number: co.orderNo });
    assert.equal((await pay.getOrder(co.orderNo))?.status, "paid");
    const m = (await (await db()).query("SELECT method FROM payment_orders WHERE order_no = $1", [co.orderNo])).rows[0];
    assert.equal(m.method, "LINE Pay");
  } finally {
    for (const k of ["TAPPAY_WALLETS", "TAPPAY_MERCHANT_ID_LINEPAY", "TAPPAY_MERCHANT_ID_JKOPAY"]) delete process.env[k];
  }
});

/** 同一台車重新報價、再建立一次訂單（車主返回修改或換手機） */
async function retry(plate: string) {
  const pay = await import("../../src/lib/payments/parking");
  const q = await pay.quoteByPlate("TXG001", plate);
  if (q.kind !== "pay") throw new Error("not pay");
  return pay.checkout({ quoteId: q.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pay.example" });
}

test("只打開付款頁就返回、沒有送出扣款：TapPay 查詢失敗也能馬上重新付款；舊付款頁不能再扣款（12/24）", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const { co } = await newOrder(plates[5]);
  queryDown = true;
  try {
    const again = await retry(plates[5]);
    assert.notEqual(again.orderNo, co.orderNo);
    assert.equal((await pay.getOrder(co.orderNo))?.status, "expired");
    const before = calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).length;
    await assert.rejects(() => chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example" }), /付款時間已過/);
    assert.equal(calls.filter((c) => c.path.endsWith("/payment/pay-by-prime")).length, before, "舊訂單沒有送去 TapPay");
  } finally { queryDown = false; }
});

test("已送出扣款（3D 進行中）且 TapPay 查詢失敗：維持擋下，避免重複扣款", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  const { co } = await newOrder(plates[6]);
  assert.equal((await chargeOrder({ orderNo: co.orderNo, prime: "prime_3ds", origin: "https://pay.example" })).next, "redirect");
  queryDown = true;
  try {
    await assert.rejects(() => retry(plates[6]), /付款正在確認中/);
    assert.equal((await pay.getOrder(co.orderNo))?.status, "pending");
  } finally { queryDown = false; }
});

test("街口沒付完、回來想改用信用卡：可以放棄剛才的付款、馬上重新付款；3D 信用卡不能放棄（12/25）", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { chargeOrder } = await import("../../src/lib/payments/tappay/charge");
  Object.assign(process.env, { TAPPAY_WALLETS: "jkopay", TAPPAY_MERCHANT_ID_JKOPAY: "62171653_JKOPAY" });
  try {
    const plate = `TPJ${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
    plates.push(plate);
    const { co, amount } = await newOrder(plate);
    assert.equal((await chargeOrder({ orderNo: co.orderNo, prime: "prime_app", origin: "https://pay.example", method: "jkopay" })).next, "redirect");
    // 同一筆訂單改按信用卡：擋下（車主畫面會出現「放棄剛才的付款」）
    await assert.rejects(() => chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example" }), /正在確認中/);
    // TapPay 那邊還是「處理中」：重新查詢也擋下，並告訴繳費頁是哪一筆
    records[co.orderNo] = [{ rec_trade_id: "DAPP", order_number: co.orderNo, bank_transaction_id: co.orderNo, amount, record_status: 4 }];
    const err = await retry(plate).catch((e) => e);
    assert.equal(err.code, "payment_in_progress");
    assert.equal(err.orderNo, co.orderNo);
    // 查詢失敗時不放棄
    queryDown = true;
    assert.equal(await pay.abandonWalletAttempt(co.orderNo), "check_failed");
    queryDown = false;
    // 放棄 → 舊訂單作廢、可以馬上重新付款（新訂單），舊訂單不能再扣款
    assert.equal(await pay.abandonWalletAttempt(co.orderNo), "released");
    assert.equal((await pay.getOrder(co.orderNo))?.status, "expired");
    const again = await retry(plate);
    assert.notEqual(again.orderNo, co.orderNo);
    await assert.rejects(() => chargeOrder({ orderNo: co.orderNo, prime: "prime_ok", origin: "https://pay.example" }), /付款時間已過/);
    // 新訂單用信用卡付款成功
    assert.equal((await chargeOrder({ orderNo: again.orderNo, prime: "prime_ok", origin: "https://pay.example" })).next, "result");
    assert.equal((await pay.getOrder(again.orderNo))?.status, "paid");
    // 萬一放棄的街口後來又付款成功：照樣入帳，並寄信提醒可能重複付款（測試環境沒有 SMTP，只記警告）
    const warns: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => { warns.push(a.map(String).join(" ")); };
    try {
      records[co.orderNo] = [{ rec_trade_id: "DAPP", order_number: co.orderNo, bank_transaction_id: co.orderNo, amount, record_status: 0, payment_method: "jko_pay" }];
      const { handleNotify } = await import("../../src/lib/payments/tappay/charge");
      await handleNotify({ order_number: co.orderNo });
    } finally { console.warn = warn; }
    assert.equal((await pay.getOrder(co.orderNo))?.status, "paid");
    assert.ok(warns.some((w) => w.includes("可能重複付款")), warns.join("\n"));

    // 街口其實已經付款成功 → 放棄時發現已付款，直接入帳
    const plate2 = `TPK${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
    plates.push(plate2);
    const b = await newOrder(plate2);
    await chargeOrder({ orderNo: b.co.orderNo, prime: "prime_app", origin: "https://pay.example", method: "jkopay" });
    records[b.co.orderNo] = [{ rec_trade_id: "DAPP", order_number: b.co.orderNo, bank_transaction_id: b.co.orderNo, amount: b.amount, record_status: 0, payment_method: "jko_pay" }];
    assert.equal(await pay.abandonWalletAttempt(b.co.orderNo), "paid");
    assert.equal((await pay.getOrder(b.co.orderNo))?.status, "paid");

    // 信用卡 3D 驗證中：不能放棄
    const plate3 = `TPM${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
    plates.push(plate3);
    const c3 = await newOrder(plate3);
    await chargeOrder({ orderNo: c3.co.orderNo, prime: "prime_3ds", origin: "https://pay.example" });
    assert.equal(await pay.abandonWalletAttempt(c3.co.orderNo), "not_wallet");
    assert.equal((await pay.getOrder(c3.co.orderNo))?.status, "pending");
  } finally {
    queryDown = false;
    for (const k of ["TAPPAY_WALLETS", "TAPPAY_MERCHANT_ID_JKOPAY"]) delete process.env[k];
  }
});
