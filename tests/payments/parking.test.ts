// npm run test:payments — 停車繳費串接統一金流：報價、建立訂單、NotifyURL 入帳、出場授權、重複通知、金額不符（需要 DATABASE_URL）
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.DATABASE_URL;
const skip = !url && "未設定 DATABASE_URL";

// 測試用商店金鑰（假的，只用來加解密）
process.env.PAYUNI_MER_ID = "S01TEST";
process.env.PAYUNI_HASH_KEY = "12345678901234567890123456789012";
process.env.PAYUNI_HASH_IV = "1234567890123456";
delete process.env.PAYUNI_ENV;

// 預設模擬統一金流「查無交易」（CI 可以連外，不能真的打到統一金流測試區）
const nativeFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input).includes("payuni.com.tw")) return new Response(JSON.stringify({ Status: "QUERY01001", Message: "查無資料" }), { status: 200 });
  return nativeFetch(input, init);
}) as typeof fetch;

const SITE = "00000000-0000-4000-8000-000000000201"; // 台中南屯停車場 TXG001
const ORG = "00000000-0000-4000-8000-000000000001";
const plate = `T${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
const plate2 = `U${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
const plate3 = `M${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
const plate4 = `ES${Math.floor(Math.random() * 1e4).toString().padStart(4, "0")}`;
const plate5 = `R${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
const plate6 = `Q${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
const plate7 = `W${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;

async function db() { return (await import("../../src/lib/db")).pool(); }
async function newSession(p: string, minutesAgo: number, type = "transient") {
  const r = await (await db()).query(
    `INSERT INTO parking_sessions (site_id, org_id, plate_no, session_type, entry_at, fee_rate_version_id)
     VALUES ($1, $2, $3, $4, now() - make_interval(mins => $5), '00000000-0000-4000-8000-000000000501') RETURNING id`,
    [SITE, ORG, p, type, minutesAgo]);
  return r.rows[0].id as string;
}

async function notify(orderNo: string, amount: number, tradeNo: string) {
  const { encrypt, hashInfo } = await import("../../src/lib/payments/payuni/crypto");
  const { POST } = await import("../../src/app/api/payments/payuni/notify/route");
  const keys = { hashKey: process.env.PAYUNI_HASH_KEY!, hashIV: process.env.PAYUNI_HASH_IV! };
  const enc = encrypt({ Status: "SUCCESS", Message: "授權成功", MerID: "S01TEST", MerTradeNo: orderNo, TradeNo: tradeNo, TradeAmt: amount, TradeStatus: "1", PaymentType: "1" }, keys);
  const form = new FormData();
  form.set("Status", "SUCCESS"); form.set("MerID", "S01TEST"); form.set("Version", "2.0");
  form.set("EncryptInfo", enc); form.set("HashInfo", hashInfo(enc, keys));
  return POST(new Request("http://localhost/api/payments/payuni/notify?site=TXG001", { method: "POST", body: form }));
}

after(async () => {
  if (!url) return;
  const p = await db();
  for (const pl of [plate, plate2, plate3, plate4, plate5, plate6, plate7]) {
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

test("報價 → 建立訂單 → NotifyURL 入帳 → 出口放行", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { decrypt } = await import("../../src/lib/payments/payuni/crypto");
  const { exitDecision } = await import("../../src/lib/edge/service");
  const sid = await newSession(plate, 135);

  await assert.rejects(() => pay.quoteByPlate("TXG001", "ZZZ9999"), /找不到這台車/);
  const q = await pay.quoteByPlate("TXG001", plate);
  assert.equal(q.kind, "pay");
  if (q.kind !== "pay") return;
  assert.equal(q.amount, 150);              // 135 分鐘，每 30 分鐘 30 元
  assert.equal(q.siteName, "台中南屯停車場");

  const co = await pay.checkout({ quoteId: q.quoteId, invoice: { kind: "company", taxId: "10000004", title: "", email: "a@example.com" }, memberId: null, origin: "https://pd.example" });
  assert.match(co.orderNo, /^PD[A-Z0-9]{8,23}$/);
  assert.equal(co.provider, "payuni");
  assert.equal(co.kind, "form");
  assert.equal(co.form.action, "https://sandbox-api.payuni.com.tw/api/upp");
  const acc = (await (await db()).query(
    "SELECT pa.provider, pa.environment FROM payment_orders o JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id WHERE o.order_no = $1", [co.orderNo])).rows[0];
  assert.deepEqual(acc, { provider: "payuni", environment: "sandbox" });
  const inner = decrypt(co.form.fields.EncryptInfo, { hashKey: process.env.PAYUNI_HASH_KEY!, hashIV: process.env.PAYUNI_HASH_IV! });
  assert.equal(inner.MerTradeNo, co.orderNo);
  assert.equal(inner.TradeAmt, "150");
  assert.equal(inner.NotifyURL, "https://pd.example/api/payments/payuni/notify?site=TXG001");
  await assert.rejects(() => pay.checkout({ quoteId: q.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pd.example" }), /金額已更新/);

  // 付款前：出口要付款
  const gw = { id: "gw", siteId: SITE, siteCode: "TXG001", orgId: ORG, configVersion: 1 };
  const before = await exitDecision(await db(), gw, { laneCode: "OUT-1", plate });
  assert.equal(before.decision?.action, "pay");

  const r1 = await notify(co.orderNo, 150, "T-1");
  assert.equal(r1.status, 200);
  const o = await pay.getOrder(co.orderNo);
  assert.equal(o?.status, "paid");
  assert.ok(o?.exitUntil);

  const exit = await exitDecision(await db(), gw, { laneCode: "OUT-1", plate });
  assert.deepEqual(exit.decision, { action: "open", reason: "paid" });

  // 重複通知：只處理一次
  const r2 = await notify(co.orderNo, 150, "T-1");
  assert.equal(r2.status, 200);
  const s = (await (await db()).query("SELECT total_charged, status FROM parking_sessions WHERE id = $1", [sid])).rows[0];
  assert.equal(Number(s.total_charged), 150);
  assert.equal(s.status, "paid");

  // 待開立發票：開立主體＝南屯統編，買方統編
  const inv = (await (await db()).query("SELECT * FROM invoice_records WHERE idempotency_key = $1", [`inv-${co.orderNo}`])).rows;
  assert.equal(inv.length, 1);
  assert.equal(inv[0].issuer_tax_id, "61079159");
  assert.equal(inv[0].invoice_type, "b2b");
  assert.equal(inv[0].buyer_tax_id, "10000004");
  assert.equal(inv[0].delivery, "email");

  // 光貿開立：TapPay 測試環境的付款 → 開在光貿測試公司；第一次失敗留待重試，重試前先用訂單編號查詢，不重複開立
  {
    const p = await db();
    const { issueInvoices } = await import("../../src/lib/einvoice/issuer");
    const acc = (await p.query(
      `INSERT INTO payment_provider_accounts (owner_org_id, provider, environment, merchant_no, credentials_ref, status)
       SELECT org_id, 'tappay', 'sandbox', 'TEST-EINV', 'test', 'active' FROM payment_orders WHERE order_no = $1
       ON CONFLICT (provider, environment, merchant_no) DO UPDATE SET status = 'active' RETURNING id`, [co.orderNo])).rows[0].id;
    await p.query("UPDATE payment_orders SET provider_account_id = $2 WHERE order_no = $1", [co.orderNo, acc]);
    const calls: { path: string; data: Record<string, unknown>; invoice: string }[] = [];
    let mode = "fail";
    const fake = (async (url: string, init: RequestInit) => {
      const f = new URLSearchParams(String(init.body));
      calls.push({ path: new URL(url).pathname, data: JSON.parse(f.get("data")!), invoice: f.get("invoice")! });
      if (mode === "fail") return new Response(JSON.stringify({ code: 9, msg: "測試錯誤" }));
      if (mode === "notfound" && url.endsWith("/json/invoice_query")) return new Response(JSON.stringify({ code: 71, msg: "查無資料" }));
      // 查詢回 data.invoice_number；開立（F0401）回最外層 invoice_number
      return new Response(JSON.stringify({ code: 0, msg: "", invoice_number: "TT00000001", random_number: "1234", data: { invoice_number: "TT00000001", random_number: "1234" } }));
    }) as unknown as typeof fetch;
    const r1 = await issueInvoices({ orderNo: co.orderNo }, fake);
    assert.deepEqual(r1, { issued: 0, failed: 0, waiting: 0 });
    assert.equal(calls[0].path, "/json/f0401");
    assert.equal(calls[0].invoice, "12345678", "測試付款開在光貿測試公司");
    assert.equal(calls[0].data.BuyerIdentifier, "10000004");
    let row = (await p.query("SELECT status, retry_count, last_error FROM invoice_records WHERE idempotency_key = $1", [`inv-${co.orderNo}`])).rows[0];
    assert.equal(row.status, "pending");
    assert.equal(row.retry_count, 1);
    assert.match(row.last_error, /測試錯誤/);
    mode = "ok";
    const r2 = await issueInvoices({ orderNo: co.orderNo }, fake);
    assert.equal(r2.issued, 1);
    assert.equal(calls[1].path, "/json/invoice_query", "重試先查詢");
    assert.equal(calls.length, 2, "查到已開立就不再開");
    row = (await p.query("SELECT status, invoice_no, vendor_env FROM invoice_records WHERE idempotency_key = $1", [`inv-${co.orderNo}`])).rows[0];
    assert.deepEqual(row, { status: "issued", invoice_no: "TT00000001", vendor_env: "test" });
    await p.query("UPDATE invoice_records SET invoice_no = NULL WHERE idempotency_key = $1", [`inv-${co.orderNo}`]);   // 測試資料不佔號

    // 正式環境：依站點判斷（12/22 業主）——南屯光貿未啟用 → 留待開、不送光貿；絕不用別站金鑰代開
    assert.match(co.orderNo, /^PDNT[A-Z0-9]+$/, "訂單編號帶站點縮寫（南屯 NT）");
    const prodAcc = (await p.query(
      `INSERT INTO payment_provider_accounts (owner_org_id, provider, environment, merchant_no, credentials_ref, status)
       SELECT org_id, 'tappay', 'production', 'PROD-EINV', 'test', 'active' FROM payment_orders WHERE order_no = $1
       ON CONFLICT (provider, environment, merchant_no) DO UPDATE SET status = 'active' RETURNING id`, [co.orderNo])).rows[0].id;
    await p.query("UPDATE payment_orders SET provider_account_id = $2 WHERE order_no = $1", [co.orderNo, prodAcc]);
    await p.query("UPDATE invoice_records SET status = 'pending', retry_count = 0, vendor_env = NULL WHERE idempotency_key = $1", [`inv-${co.orderNo}`]);
    const saved = { sites: process.env.EINVOICE_SITES, keys: process.env.AMEGO_KEYS };
    const rec = async () => (await p.query("SELECT id, status, last_error, retry_count, issuer_tax_id FROM invoice_records WHERE idempotency_key = $1", [`inv-${co.orderNo}`])).rows[0];
    try {
      delete process.env.EINVOICE_SITES;                                  // 預設只有沙鹿
      process.env.AMEGO_KEYS = JSON.stringify({ "61082892": "SHALU-KEY" }); // 只有沙鹿金鑰
      const n0 = calls.length;
      const w1 = await issueInvoices({ orderNo: co.orderNo }, fake);
      assert.deepEqual(w1, { issued: 0, failed: 0, waiting: 1 });
      assert.equal(calls.length, n0, "南屯未啟用：不呼叫光貿");
      let r = await rec();
      assert.equal(r.status, "pending"); assert.equal(r.retry_count, 0, "不重試、不累計次數"); assert.match(r.last_error, /尚未啟用/);
      process.env.EINVOICE_SITES = "TXG001,TXG002";                       // 南屯啟用了，但還沒有南屯金鑰
      await issueInvoices({ orderNo: co.orderNo }, fake);
      assert.equal(calls.length, n0, "沒有南屯金鑰：不改用沙鹿金鑰");
      r = await rec(); assert.equal(r.status, "pending"); assert.match(r.last_error, /App Key/);
      process.env.AMEGO_KEYS = JSON.stringify({ "61082892": "SHALU-KEY", [r.issuer_tax_id]: "NANTUN-KEY" });
      mode = "ok";
      await issueInvoices({ orderNo: co.orderNo }, fake);
      assert.equal(calls.at(-1)!.invoice, r.issuer_tax_id, "用南屯自己的統編開立");
      assert.equal((await rec()).status, "issued");
      await p.query("UPDATE invoice_records SET invoice_no = NULL, status = 'pending' WHERE idempotency_key = $1", [`inv-${co.orderNo}`]);
      const { voidUnissued, listUnissued, requeueFailed } = await import("../../src/lib/einvoice/pending");
      // 重新開立：失敗的排回待開，重送前先查詢；查詢出錯不開新的；查無資料才開
      const setFailed = () => p.query("UPDATE invoice_records SET invoice_no = NULL, status = 'failed', retry_count = 8 WHERE id = $1", [r.id]);
      await p.query("UPDATE payment_orders SET status = 'paid' WHERE order_no = $1", [co.orderNo]);
      assert.equal(await requeueFailed([r.id], "owner@example.com", ["TXG001"]), 0, "待開的不用重排");
      await setFailed();
      assert.equal(await requeueFailed([r.id], "owner@example.com", ["TXG002"]), 0, "看不到的站不能重排");
      await p.query("UPDATE payment_orders SET refunded_amount = amount WHERE order_no = $1", [co.orderNo]);
      assert.equal(await requeueFailed([r.id], "owner@example.com", ["TXG001"]), 0, "已退款、發票還沒調整的不重開");
      await p.query("UPDATE payment_orders SET refunded_amount = 0 WHERE order_no = $1", [co.orderNo]);
      const n1 = calls.length;
      assert.equal(await requeueFailed([r.id], "owner@example.com", ["TXG001"]), 1);
      assert.equal(await requeueFailed([r.id], "owner@example.com", ["TXG001"]), 0, "連按兩次只排一次");
      assert.equal(calls.length, n1, "排入時不呼叫光貿");
      assert.equal((await rec()).status, "pending");
      mode = "fail";
      await issueInvoices({ orderNo: co.orderNo }, fake);
      assert.deepEqual(calls.slice(n1).map((x) => x.path), ["/json/invoice_query"], "查詢出錯：不送開立");
      assert.equal((await rec()).status, "pending");
      mode = "notfound";
      await issueInvoices({ orderNo: co.orderNo }, fake);
      assert.deepEqual(calls.slice(n1 + 1).map((x) => x.path), ["/json/invoice_query", "/json/f0401"], "查無資料才開立");
      assert.equal((await rec()).status, "issued");
      await setFailed();
      await requeueFailed([r.id], "owner@example.com", ["TXG001"]);
      mode = "ok";
      const n2 = calls.length;
      await issueInvoices({ orderNo: co.orderNo }, fake);
      assert.deepEqual(calls.slice(n2).map((x) => x.path), ["/json/invoice_query"], "光貿已有發票：不重複開立");
      assert.equal((await rec()).status, "issued");
      assert.equal((await p.query("SELECT count(*)::int AS n FROM audit_logs WHERE target_id = $1 AND action = 'einvoice.requeue'", [r.id])).rows[0].n, 2);
      await p.query("UPDATE invoice_records SET invoice_no = NULL, status = 'pending' WHERE id = $1", [r.id]);
      // 自己人測試：標記不開立（寫稽核紀錄）；只限看得到的站
      assert.ok((await listUnissued(["TXG001"])).some((x) => x.orderNo === co.orderNo));
      assert.equal(await voidUnissued(r.id, "內部測試，已退款", "owner@example.com", ["TXG002"]), "not_found");
      assert.equal(await voidUnissued(r.id, "內部測試，已退款", "owner@example.com", ["TXG001"]), "ok");
      assert.equal((await rec()).status, "voided");
      assert.equal(await voidUnissued(r.id, "再一次", "owner@example.com", ["TXG001"]), "not_pending");
      const a = (await p.query("SELECT actor_id, action, reason FROM audit_logs WHERE target_id = $1 AND action = 'einvoice.void'", [r.id])).rows[0];
      assert.deepEqual(a, { actor_id: "owner@example.com", action: "einvoice.void", reason: "內部測試，已退款" });
      assert.ok(!(await listUnissued(["TXG001"])).some((x) => x.orderNo === co.orderNo), "不開立後不再列出");
    } finally {
      if (saved.sites === undefined) delete process.env.EINVOICE_SITES; else process.env.EINVOICE_SITES = saved.sites;
      if (saved.keys === undefined) delete process.env.AMEGO_KEYS; else process.env.AMEGO_KEYS = saved.keys;
    }
  }

  // 已付款後再查：不用再付
  const again = await pay.quoteByPlate("TXG001", plate);
  assert.equal(again.kind, "paid");
});

test("金額不符、簽章錯誤不入帳；付款進行中不重複建立訂單", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  await newSession(plate2, 45);
  const q = await pay.quoteByPlate("TXG001", plate2);
  assert.equal(q.kind, "pay");
  if (q.kind !== "pay") return;
  const co = await pay.checkout({ quoteId: q.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pd.example" });

  const q2 = await pay.quoteByPlate("TXG001", plate2);
  if (q2.kind !== "pay") throw new Error("應為待付款");
  // 向統一金流查詢失敗時（網路問題）：寧可擋下，不重複建立訂單
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("payuni.com.tw")) throw new Error("network down");
    return realFetch(input);
  }) as typeof fetch;
  try {
    await assert.rejects(() => pay.checkout({ quoteId: q2.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pd.example" }), /正在確認中/);
  } finally { globalThis.fetch = realFetch; }

  const bad = await notify(co.orderNo, q.amount + 1, "T-2");
  assert.equal(bad.status, 400);
  assert.equal((await pay.getOrder(co.orderNo))?.status, "pending");

  const { POST } = await import("../../src/app/api/payments/payuni/notify/route");
  const form = new FormData();
  form.set("MerID", "S01TEST"); form.set("EncryptInfo", "abcd"); form.set("HashInfo", "FFFF");
  const forged = await POST(new Request("http://localhost/api/payments/payuni/notify?site=TXG001", { method: "POST", body: form }));
  assert.equal(forged.status, 400);
  assert.equal((await pay.getOrder(co.orderNo))?.status, "pending");
});

test("月租車、免費時間內不用付款", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  await newSession(plate3, 5);
  assert.equal((await pay.quoteByPlate("TXG001", plate3)).kind, "free");
});

test("每站可以設定自己的商店金鑰", async () => {
  const { loadPayuniConfig } = await import("../../src/lib/payments/payuni/client");
  const env = { PAYUNI_MER_ID: "S0", PAYUNI_HASH_KEY: "a".repeat(32), PAYUNI_HASH_IV: "b".repeat(16),
    PAYUNI_MER_ID_TXG002: "S2", PAYUNI_HASH_KEY_TXG002: "c".repeat(32), PAYUNI_HASH_IV_TXG002: "d".repeat(16), PAYUNI_ENV: "production" } as unknown as NodeJS.ProcessEnv;
  assert.equal(loadPayuniConfig(env, "TXG001")?.merId, "S0");
  assert.equal(loadPayuniConfig(env, "TXG002")?.merId, "S2");
  assert.equal(loadPayuniConfig(env, "TXG002")?.env, "production");
  assert.throws(() => loadPayuniConfig({ ...env, PAYUNI_HASH_IV_TXG002: "" } as NodeJS.ProcessEnv, "TXG002"), /不完整/);
});

test("重新付款：統一金流查無上一筆交易 → 舊訂單作廢、可以重新付款", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const plate4 = `R${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
  await newSession(plate4, 60);
  const q = await pay.quoteByPlate("TXG001", plate4);
  if (q.kind !== "pay") throw new Error("應為待付款");
  const first = await pay.checkout({ quoteId: q.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pd.example" });

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("payuni.com.tw/api/trade/query")) return new Response(JSON.stringify({ Status: "QUERY01001", Message: "查無資料" }), { status: 200 });
    return realFetch(input);
  }) as typeof fetch;
  try {
    const q2 = await pay.quoteByPlate("TXG001", plate4);
    if (q2.kind !== "pay") throw new Error("應為待付款");
    const second = await pay.checkout({ quoteId: q2.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pd.example" });
    assert.notEqual(second.orderNo, first.orderNo);
    assert.equal((await pay.getOrder(first.orderNo))?.status, "expired");
    // 晚到的付款通知（舊訂單已作廢，但車主其實付了）：仍要入帳，之後由後台處理退款
    globalThis.fetch = realFetch;
    const late = await notify(first.orderNo, q.amount, "T-LATE");
    assert.equal(late.status, 200);
    assert.equal((await pay.getOrder(first.orderNo))?.status, "paid");
  } finally {
    globalThis.fetch = realFetch;
    const p = await db();
    const s = (await p.query("SELECT id FROM parking_sessions WHERE plate_no = $1", [plate4])).rows.map((r) => r.id);
    await p.query("DELETE FROM invoice_records WHERE payment_order_id IN (SELECT id FROM payment_orders WHERE session_id = ANY($1))", [s]);
    await p.query("DELETE FROM exit_authorizations WHERE session_id = ANY($1)", [s]);
    await p.query("DELETE FROM payment_transactions WHERE payment_order_id IN (SELECT id FROM payment_orders WHERE session_id = ANY($1))", [s]);
    await p.query("DELETE FROM payment_orders WHERE session_id = ANY($1)", [s]);
    await p.query("DELETE FROM parking_fee_quotes WHERE session_id = ANY($1)", [s]);
    await p.query("DELETE FROM parking_sessions WHERE id = ANY($1)", [s]);
  }
});

test("繳費頁搜尋：省略 -、只打數字選車、辨識混淆", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const sid = await newSession(plate4, 95);
  const digits = plate4.slice(2);

  const exact = await pay.searchByPlate("TXG001", `${plate4.slice(0, 2).toLowerCase()} ${digits}`);
  assert.equal(exact.kind, "pay");
  if (exact.kind === "pay") { assert.equal(exact.plate, `ES-${digits}`); assert.equal(exact.photo, null); }

  const byDigits = await pay.searchByPlate("TXG001", digits);
  assert.equal(byDigits.kind, "choose");
  if (byDigits.kind !== "choose") return;
  const mine = byDigits.candidates.find((c) => c.ref === sid);
  assert.ok(mine, "候選要包含這台車");
  assert.equal(mine!.plate, `E*-${digits}`, "候選車牌要遮蔽");

  const picked = await pay.quoteBySessionRef("TXG001", sid);
  assert.equal(picked.kind, "pay");
  if (picked.kind === "pay") assert.equal(picked.amount, 120);

  const confused = await pay.searchByPlate("TXG001", `E5${digits}`);   // S 被看成 5
  assert.equal(confused.kind, "choose");
  if (confused.kind === "choose") assert.ok(confused.candidates.some((c) => c.ref === sid));

  await assert.rejects(() => pay.quoteBySessionRef("TXG002", sid), /找不到這台車/, "別的場站不能用這個 ref");
  await assert.rejects(() => pay.searchByPlate("TXG001", "12"), /4 個數字/);

  // 共用入口（不分站）：一次查兩站，車主不用選停車場
  const both = ["TXG001", "TXG002"];
  const anySite = await pay.searchByPlate(both, plate4);
  assert.equal(anySite.kind, "pay");
  if (anySite.kind === "pay") assert.equal(anySite.siteName, "台中南屯停車場");
  const anyDigits = await pay.searchByPlate(both, digits);
  assert.equal(anyDigits.kind, "choose");
  const anyRef = await pay.quoteBySessionRef(both, sid);
  assert.equal(anyRef.kind, "pay");
  await assert.rejects(() => pay.searchByPlate("TXG002", plate4), /找不到/, "只查沙鹿時找不到南屯的車");
});

test("TapPay 對帳：偵測退款 → 同期全額作廢、部分退款開折讓；兩邊對不上會列出來（12/24）", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { issueInvoices } = await import("../../src/lib/einvoice/issuer");
  const { reconcileOnce, reportText } = await import("../../src/lib/payments/reconcile");
  const p = await db();
  // 兩張已付款的 TapPay（測試環境）訂單，發票開在光貿測試公司
  const paid: { orderNo: string; amount: number }[] = [];
  for (const pl of [plate5, plate6]) {
    await newSession(pl, 135);
    const q = await pay.quoteByPlate("TXG001", pl);
    if (q.kind !== "pay") throw new Error("應該要付款");
    const co = await pay.checkout({ quoteId: q.quoteId, invoice: { kind: "donate", loveCode: "919" }, memberId: null, origin: "https://pd.example" });
    assert.equal((await notify(co.orderNo, q.amount, `T-${pl}`)).status, 200);
    const acc = (await p.query(
      `INSERT INTO payment_provider_accounts (owner_org_id, provider, environment, merchant_no, credentials_ref, status)
       SELECT org_id, 'tappay', 'sandbox', 'TEST-EINV', 'test', 'active' FROM payment_orders WHERE order_no = $1
       ON CONFLICT (provider, environment, merchant_no) DO UPDATE SET status = 'active' RETURNING id`, [co.orderNo])).rows[0].id;
    await p.query("UPDATE payment_orders SET provider_account_id = $2 WHERE order_no = $1", [co.orderNo, acc]);
    paid.push({ orderNo: co.orderNo, amount: q.amount });
  }
  const calls: { path: string; data: unknown }[] = [];
  let n = 0;
  const fake = (async (url: string, init: RequestInit) => {
    const f = new URLSearchParams(String(init.body));
    calls.push({ path: new URL(url).pathname, data: JSON.parse(f.get("data")!) });
    n++;
    return new Response(JSON.stringify({ code: 0, msg: "", invoice_number: `RR${String(n).padStart(8, "0")}`, random_number: "1234" }));
  }) as unknown as typeof fetch;
  for (const o of paid) await issueInvoices({ orderNo: o.orderNo }, fake);
  const inv = async (orderNo: string) => (await p.query(
    "SELECT status, amount, allowance_amount, allowance_numbers, invoice_no FROM invoice_records WHERE idempotency_key = $1", [`inv-${orderNo}`])).rows[0];
  assert.equal((await inv(paid[0].orderNo)).status, "issued");

  const [a, b] = paid;
  const cfg = { env: "sandbox", partnerKey: "x", merchantId: "x", appId: "1", appKey: "x", threeDS: true } as const;
  const list = (async () => [
    { rec_trade_id: "R1", order_number: a.orderNo, bank_transaction_id: a.orderNo, amount: a.amount, record_status: 3, refund_amount: a.amount },
    { rec_trade_id: "R2", order_number: b.orderNo, bank_transaction_id: b.orderNo, amount: b.amount, record_status: 2, refund_amount: 20 },
    { rec_trade_id: "R3", order_number: "PDZZZZZZZZZZ", bank_transaction_id: "x", amount: 99, record_status: 1 },
    { rec_trade_id: "R4", order_number: "OTHERSHOP1", bank_transaction_id: "x", amount: 5, record_status: 1 },
  ]) as never;
  calls.length = 0;
  const r = await reconcileOnce(cfg, { list, fetchImpl: fake, now: Date.now() + 15 * 60_000 });
  assert.deepEqual(r.refundsDetected.map((x) => x.refunded).sort((x, y) => x - y), [20, a.amount].sort((x, y) => x - y));
  assert.equal(r.invoices.voided, 1, "同期全額退款 → 作廢");
  assert.equal(r.invoices.allowance, 1, "部分退款 → 折讓");
  assert.ok(r.issues.some((x) => x.includes("PDZZZZZZZZZZ")), "TapPay 有、系統沒有 → 列出");
  assert.ok(!r.issues.some((x) => x.includes("OTHERSHOP1")), "不是本系統的訂單編號不比對");
  const voidCall = calls.find((c) => c.path === "/json/f0501");
  assert.deepEqual(voidCall?.data, [{ CancelInvoiceNumber: (await inv(a.orderNo)).invoice_no, CancelReason: "全額退款" }]);
  const g = calls.find((c) => c.path === "/json/g0401")?.data as { AllowanceType: number; TotalAmount: number; TaxAmount: number; ProductItem: { OriginalInvoiceNumber: string }[] }[];
  assert.equal(g[0].AllowanceType, 2);
  assert.equal(g[0].TotalAmount + g[0].TaxAmount, 20, "折讓含稅 20 元＝未稅＋稅額");
  assert.equal(g[0].ProductItem[0].OriginalInvoiceNumber, (await inv(b.orderNo)).invoice_no);
  assert.equal((await inv(a.orderNo)).status, "voided");
  const ib = await inv(b.orderNo);
  assert.equal(ib.status, "allowance"); assert.equal(Number(ib.allowance_amount), 20); assert.equal(ib.allowance_numbers.length, 1);
  const st = (await p.query("SELECT order_no, status, refunded_amount FROM payment_orders WHERE order_no = ANY($1) ORDER BY order_no", [[a.orderNo, b.orderNo]])).rows;
  assert.deepEqual(new Set(st.map((x) => x.status)), new Set(["refunded", "partially_refunded"]));

  // 重跑：不重複作廢／折讓
  calls.length = 0;
  const r2 = await reconcileOnce(cfg, { list, fetchImpl: fake, now: Date.now() + 15 * 60_000 });
  assert.equal(r2.refundsDetected.length, 0);
  assert.equal(calls.length, 0, "已處理的退款不再送光貿");
  assert.match(reportText(r).subject, /每日對帳/);
  const audits = Number((await p.query("SELECT count(*) FROM audit_logs WHERE actor_id = 'tappay-reconcile' AND reason LIKE ANY($1)", [[`%${a.orderNo}%`, `%${b.orderNo}%`]])).rows[0].count);
  assert.ok(audits >= 2, "退款與發票處理都有稽核紀錄");
  await p.query("UPDATE invoice_records SET invoice_no = NULL WHERE idempotency_key = ANY($1)", [[`inv-${a.orderNo}`, `inv-${b.orderNo}`]]);
});

test("載具不存在 → 不重試、寄信一次；後台修改載具後重新開立（12/29）", { skip }, async () => {
  const pay = await import("../../src/lib/payments/parking");
  const { issueInvoices } = await import("../../src/lib/einvoice/issuer");
  const { changeCarrier, listUnissued, parseCarrierChange } = await import("../../src/lib/einvoice/pending");
  const { checkInvoiceFailures } = await import("../../src/lib/alerts/invoiceFailed");
  const p = await db();
  await newSession(plate7, 135);
  const q = await pay.quoteByPlate("TXG001", plate7);
  if (q.kind !== "pay") throw new Error("應該要付款");
  const co = await pay.checkout({ quoteId: q.quoteId, invoice: { kind: "mobile", barcode: "/ABC+123" }, memberId: null, origin: "https://pd.example" });
  assert.equal((await notify(co.orderNo, q.amount, `T-${plate7}`)).status, 200);
  const acc = (await p.query(
    `INSERT INTO payment_provider_accounts (owner_org_id, provider, environment, merchant_no, credentials_ref, status)
     SELECT org_id, 'tappay', 'production', 'PROD-EINV', 'test', 'active' FROM payment_orders WHERE order_no = $1
     ON CONFLICT (provider, environment, merchant_no) DO UPDATE SET status = 'active' RETURNING id`, [co.orderNo])).rows[0].id;
  await p.query("UPDATE payment_orders SET provider_account_id = $2 WHERE order_no = $1", [co.orderNo, acc]);
  await p.query("UPDATE invoice_records SET failure_alerted_at = now() WHERE status = 'failed'");   // 其他測試留下的不干擾
  const rec = async () => (await p.query("SELECT * FROM invoice_records WHERE idempotency_key = $1", [`inv-${co.orderNo}`])).rows[0];
  const saved = { sites: process.env.EINVOICE_SITES, keys: process.env.AMEGO_KEYS };
  const calls: { path: string; data: Record<string, unknown> }[] = [];
  let bad = true;
  const fake = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push({ path, data: JSON.parse(new URLSearchParams(String(init.body)).get("data")!) });
    if (path === "/json/invoice_query") return new Response(JSON.stringify({ code: 71, msg: "查無資料" }));
    return new Response(JSON.stringify(bad ? { code: 3040132, msg: "載具號碼不存在" } : { code: 0, msg: "", invoice_number: "CC00000001", random_number: "1234" }));
  }) as unknown as typeof fetch;
  const mails: { subject: string; text: string }[] = [];
  const send = async (m: { subject: string; text: string }) => { mails.push(m); return true; };
  try {
    process.env.EINVOICE_SITES = "TXG001";
    process.env.AMEGO_KEYS = JSON.stringify({ "61079159": "NANTUN-KEY" });
    await issueInvoices({ orderNo: co.orderNo }, fake);
    let r = await rec();
    assert.equal(r.status, "failed", "載具不存在：一次就列為失敗");
    assert.equal(r.retry_count, 1);

    assert.equal((await checkInvoiceFailures(p, async () => false)).alerted, 0);
    assert.equal((await rec()).failure_alerted_at, null, "沒寄成功：下次再寄");
    assert.equal((await checkInvoiceFailures(p, send)).alerted, 1);
    assert.equal((await checkInvoiceFailures(p, send)).alerted, 0, "同一次失敗只寄一封");
    assert.equal(mails.length, 1);
    assert.match(mails[0].text, new RegExp(plate7)); assert.match(mails[0].text, /手機條碼不存在/);

    const row = (await listUnissued(["TXG001"])).find((x) => x.orderNo === co.orderNo)!;
    assert.equal(row.carrier, "存入手機條碼 /ABC+123"); assert.equal(row.company, false);

    assert.ok("error" in parseCarrierChange("mobile", "ABC123"), "格式錯誤");
    assert.ok("error" in parseCarrierChange("company", "10000004"), "不能改成統編");
    const ok = parseCarrierChange("mobile", "/xyz-789"); if ("error" in ok) throw new Error(ok.error);
    assert.deepEqual(ok.choice, { kind: "mobile", barcode: "/XYZ-789" });

    assert.equal(await changeCarrier(r.id, { kind: "none" }, "聯絡不到車主", "owner@example.com", ["TXG002"]), "not_found");
    await p.query("UPDATE payment_orders SET refunded_amount = amount WHERE order_no = $1", [co.orderNo]);
    assert.equal(await changeCarrier(r.id, { kind: "none" }, "聯絡不到車主", "owner@example.com", ["TXG001"]), "refunded");
    await p.query("UPDATE payment_orders SET refunded_amount = 0 WHERE order_no = $1", [co.orderNo]);
    await p.query("UPDATE invoice_records SET invoice_type = 'b2b', buyer_tax_id = '10000004' WHERE id = $1", [r.id]);
    assert.equal(await changeCarrier(r.id, { kind: "none" }, "聯絡不到車主", "owner@example.com", ["TXG001"]), "company");
    await p.query("UPDATE invoice_records SET invoice_type = 'b2c', buyer_tax_id = NULL WHERE id = $1", [r.id]);

    assert.equal(await changeCarrier(r.id, { kind: "none" }, "聯絡不到車主", "owner@example.com", ["TXG001"]), "ok");
    r = await rec();
    assert.equal(r.status, "pending"); assert.equal(r.delivery, "paper_print"); assert.equal(r.failure_alerted_at, null);
    assert.equal(await changeCarrier(r.id, { kind: "none" }, "再一次", "owner@example.com", ["TXG001"]), "not_failed");
    bad = false; calls.length = 0;
    await issueInvoices({ orderNo: co.orderNo }, fake);
    assert.deepEqual(calls.map((x) => x.path), ["/json/invoice_query", "/json/f0401"], "先查詢再開立");
    assert.equal(calls[1].data.CarrierType, ""); assert.equal(calls[1].data.CarrierId1, ""); assert.equal(calls[1].data.NPOBAN, "");
    assert.equal((await rec()).status, "issued");
    const a = (await p.query("SELECT reason, before_value, after_value FROM audit_logs WHERE target_id = $1 AND action = 'einvoice.carrier_change'", [r.id])).rows;
    assert.equal(a.length, 1); assert.equal(a[0].reason, "聯絡不到車主");
    assert.ok(!JSON.stringify(a[0]).includes("/ABC+123"), "稽核不存完整條碼");
    await p.query("UPDATE invoice_records SET invoice_no = NULL WHERE id = $1", [r.id]);
  } finally {
    if (saved.sites === undefined) delete process.env.EINVOICE_SITES; else process.env.EINVOICE_SITES = saved.sites;
    if (saved.keys === undefined) delete process.env.AMEGO_KEYS; else process.env.AMEGO_KEYS = saved.keys;
  }
});
