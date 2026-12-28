// npm run test:edge — 工控機與雲端連線（需要 DATABASE_URL，資料庫已套用 migration 與種子資料）
// 每個測試都在交易中執行，結束時 ROLLBACK，不會留下資料。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import pg from "pg";
import { quote } from "../../src/lib/billing/fee";
import {
  authenticate, commandResult, createPairingCode, getConfig, heartbeat, ingestEvents, pairEdge, requestGateCommand, takeCommands,
  recordImage, currentSchedule, type EdgeEvent, type Gateway,
} from "../../src/lib/edge/service";
import { getSessionDetail, photoPath } from "../../src/lib/sessionPhotos";
import { liveLaneCodes, saveSnapshot, watchLane } from "../../src/lib/edge/live";
import { saveDisplay } from "../../src/lib/displayServer";

const url = process.env.DATABASE_URL;
const SITE = "00000000-0000-4000-8000-000000000201";
const pool = url ? new pg.Pool({ connectionString: url }) : null;
after(() => pool?.end());

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const uid = () => `TXG001-${randomUUID()}`;
// 每個測試用隨機車牌，不受資料庫既有資料影響
const L = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const rp = () => `T${L[Math.floor(Math.random() * 24)]}${L[Math.floor(Math.random() * 24)]}-${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;
// 預期金額依資料庫裡這個站目前的費率算（南屯平日、假日不同，測試資料庫的費率也可能不同）
async function feeFor(c: pg.PoolClient, minutes: number): Promise<number> {
  const entry = ago(minutes);
  const sch = await currentSchedule(c, SITE, new Date(entry));   // 跟出口報價一樣，用入場當時生效的費率
  return quote(sch!.schedule, entry, new Date().toISOString()).amount;
}
const ev = (type: EdgeEvent["type"], laneCode: string, minAgo: number, extra: Partial<EdgeEvent> = {}): EdgeEvent =>
  ({ uid: uid(), type, laneCode, occurredAt: ago(minAgo), ...extra });

async function inTx(fn: (c: pg.PoolClient) => Promise<void>) {
  const c = await pool!.connect();
  try { await c.query("BEGIN"); await fn(c); } finally { await c.query("ROLLBACK"); c.release(); }
}
async function paired(c: pg.PoolClient): Promise<{ gw: Gateway; key: string }> {
  const { code } = await createPairingCode(c, { siteId: SITE, edgeName: "測試工控機" });
  const r = await pairEdge(c, { code, hardware: { model: "test", agentVersion: "0.1.0" } });
  return { gw: (await authenticate(c, `Bearer ${r.deviceKey}`))!, key: r.deviceKey };
}

const t = (name: string, fn: (c: pg.PoolClient) => Promise<void>) => test(name, { skip: !url && "未設定 DATABASE_URL" }, () => inTx(fn));

t("配對：配對碼只能用一次、錯誤會拒絕；新工控機配對後舊的金鑰失效", async (c) => {
  const { code } = await createPairingCode(c, { siteId: SITE, edgeName: "A" });
  await assert.rejects(pairEdge(c, { code: "00000000" === code ? "11111111" : "00000000", hardware: {} }), /配對碼錯誤/);
  const first = await pairEdge(c, { code, hardware: {} });
  assert.match(first.deviceKey, /^pdk_/);
  assert.equal(first.site.code, "TXG001");
  await assert.rejects(pairEdge(c, { code, hardware: {} }), /已使用/);
  assert.ok(await authenticate(c, `Bearer ${first.deviceKey}`));
  const { code: code2 } = await createPairingCode(c, { siteId: SITE, edgeName: "B" });
  await pairEdge(c, { code: code2, hardware: {} });
  assert.equal(await authenticate(c, `Bearer ${first.deviceKey}`), null);
  assert.equal(await authenticate(c, "Bearer pdk_wrong"), null);
  const stored = await c.query("SELECT count(*)::int n FROM edge_gateways WHERE key_hash LIKE 'pdk_%'");
  assert.equal(stored.rows[0].n, 0, "金鑰不能存明碼");
});

t("心跳與設定下載：車道、設備、費率", async (c) => {
  const { gw } = await paired(c);
  const hb = await heartbeat(c, gw, { agentVersion: "0.1.0", queueDepth: 3, devices: [{ id: "00000000-0000-4000-8000-000000000401", status: "online" }] });
  assert.equal(hb.pendingCommands, 0);
  const cfg = await getConfig(c, gw);
  assert.deepEqual(cfg.lanes.map((l) => l.code), ["IN-1", "OUT-1"]);
  assert.equal(cfg.lanes[0].devices.find((d) => d.type === "lpr_camera")?.ip, "192.168.57.100");
  // 南屯費率（2026-12-25 看板）：平日每半小時 25 元、當日最高 200；假日 30 元、無上限；國定假日清單隨費率下發
  assert.equal(cfg.rates?.base.unitPrice, 25);
  assert.equal(cfg.rates?.base.dailyCap, 200);
  assert.equal(cfg.rates?.base.capWindow, "calendar_day");
  assert.equal(cfg.rates?.base.holiday?.unitPrice, 30);
  assert.equal(cfg.rates?.base.holiday?.dailyCap, null);
  assert.ok(cfg.rates?.base.holiday?.dates.includes("2027-06-09"));
  const g = await c.query("SELECT status, last_status FROM edge_gateways WHERE id = $1", [gw.id]);
  assert.equal(g.rows[0].status, "online");
  assert.equal(g.rows[0].last_status.queueDepth, 3);
});

t("入場建立紀錄；同一事件重送不重複", async (c) => {
  const { gw } = await paired(c);
  const plate = rp();
  const e = ev("plate_read", "IN-1", 50, { plate: plate.toLowerCase(), confidence: 0.96 });
  const [r1] = await ingestEvents(c, gw, [e]);
  assert.equal(r1.status, "accepted");
  assert.deepEqual(r1.decision, { action: "open", reason: "entry" });
  const [r2] = await ingestEvents(c, gw, [e]);
  assert.equal(r2.status, "duplicate");
  assert.equal(r2.sessionId, r1.sessionId);
  const s = await c.query("SELECT plate_no, status FROM parking_sessions WHERE id = $1", [r1.sessionId]);
  assert.deepEqual(s.rows[0], { plate_no: plate.replace("-", ""), status: "open" });
});

t("出口報價：10 分鐘內免費；45 分鐘收 60 元；沒有入場紀錄要人工處理", async (c) => {
  const p_AAA = rp(), p_BBB = rp(), p_ZZZ = rp();
  const { gw } = await paired(c);
  await ingestEvents(c, gw, [ev("plate_read", "IN-1", 8, { plate: p_AAA })]);
  const [free] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_AAA })]);
  assert.deepEqual(free.decision, { action: "open", reason: "free" });

  await ingestEvents(c, gw, [ev("plate_read", "IN-1", 45, { plate: p_BBB })]);
  const [pay] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_BBB })]);
  assert.deepEqual(pay.decision, { action: "pay", amount: await feeFor(c, 45), reason: "unpaid" });

  const [none] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_ZZZ })]);
  assert.deepEqual(none.decision, { action: "hold", reason: "no_entry_record" });
});

t("剛進場 2 分鐘內出口相機看到同一台車（場內迴轉）：不開閘、不結案（12/25 南屯 BSP-8786）", async (c) => {
  const p_TRN = rp();
  const { gw } = await paired(c);
  const [inn] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 1, { plate: p_TRN })]);
  const [turn] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_TRN })]);
  assert.deepEqual(turn.decision, { action: "hold", reason: "just_entered" });
  const s = await c.query("SELECT status FROM parking_sessions WHERE id = $1", [inn.sessionId]);
  assert.equal(s.rows[0].status, "open", "還在場內");
  // 2 分鐘後照常（免費時段內放行）
  await c.query("UPDATE parking_sessions SET entry_at = now() - interval '150 seconds' WHERE id = $1", [inn.sessionId]);
  const [later] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_TRN })]);
  assert.deepEqual(later.decision, { action: "open", reason: "free" });
});

t("付款後超過 15 分鐘才離場：從入場重算，補收差額", async (c) => {
  const p_CCC = rp();
  const { gw } = await paired(c);
  // 130 分鐘前入場；40 分鐘前（停 90 分＝3 單位）付了 90 元；現在停 130 分＝5 單位＝150 → 補 60
  const [inn] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 130, { plate: p_CCC })]);
  await c.query("UPDATE parking_sessions SET status = 'paid', total_charged = 90 WHERE id = $1", [inn.sessionId]);
  await c.query("INSERT INTO exit_authorizations (session_id, site_id, plate_no, source, valid_from, valid_until) VALUES ($1, $2, $3, 'payment', $4, $5)",
    [inn.sessionId, SITE, p_CCC.replace("-", ""), ago(40), ago(25)]);
  const [late] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_CCC })]);
  assert.deepEqual(late.decision, { action: "pay", amount: (await feeFor(c, 130)) - 90, reason: "overstay" });
});

t("寬限內離場放行，通過後結案並作廢授權", async (c) => {
  const p_DDD = rp();
  const { gw } = await paired(c);
  const [inn] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 70, { plate: p_DDD })]);
  await c.query("UPDATE parking_sessions SET status = 'paid', total_charged = 90 WHERE id = $1", [inn.sessionId]);
  await c.query("INSERT INTO exit_authorizations (session_id, site_id, plate_no, source, valid_from, valid_until) VALUES ($1, $2, $3, 'payment', $4, now() + interval '10 minutes')",
    [inn.sessionId, SITE, p_DDD.replace("-", ""), ago(5)]);
  const [ok] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p_DDD })]);
  assert.deepEqual(ok.decision, { action: "open", reason: "paid" });
  const [passed] = await ingestEvents(c, gw, [ev("vehicle_passed", "OUT-1", 0, { plate: p_DDD, sessionId: inn.sessionId })]);
  assert.equal(passed.sessionId, inn.sessionId);
  const s = await c.query("SELECT status FROM parking_sessions WHERE id = $1", [inn.sessionId]);
  assert.equal(s.rows[0].status, "closed");
  const a = await c.query("SELECT status FROM exit_authorizations WHERE session_id = $1", [inn.sessionId]);
  assert.equal(a.rows[0].status, "used");
  const [again] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 0, { plate: p_DDD })]);
  assert.notEqual(again.sessionId, inn.sessionId, "再次入場要建立新紀錄");
});

t("雷達還沒接：出口柵欄打開就結案，之後的通過訊號不重複處理（12/25 方案 B）", async (c) => {
  const p_GGG = rp();
  const { gw } = await paired(c);
  const [inn] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 5, { plate: p_GGG })]);
  const v0 = Number((await c.query("SELECT config_version FROM edge_gateways WHERE id = $1", [gw.id])).rows[0].config_version);
  const [opened] = await ingestEvents(c, gw, [ev("gate_opened", "OUT-1", 0, { plate: p_GGG, payload: { by: "auto", reason: "free" } })]);
  assert.equal(opened.sessionId, inn.sessionId);
  const s = await c.query("SELECT status, exit_at IS NOT NULL AS has_exit FROM parking_sessions WHERE id = $1", [inn.sessionId]);
  assert.equal(s.rows[0].status, "closed");
  assert.equal(s.rows[0].has_exit, true);
  const v1 = Number((await c.query("SELECT config_version FROM edge_gateways WHERE id = $1", [gw.id])).rows[0].config_version);
  assert.ok(v1 > v0, "結案後要讓工控機重新下載場內名單");
  const [passed] = await ingestEvents(c, gw, [ev("vehicle_passed", "OUT-1", 0, { plate: p_GGG, sessionId: inn.sessionId })]);
  assert.equal(passed.sessionId, undefined, "已結案，通過訊號略過");
  // 入口柵欄打開不會結案
  const p_HHH = rp();
  const [in2] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 1, { plate: p_HHH })]);
  await ingestEvents(c, gw, [ev("gate_opened", "IN-1", 0, { plate: p_HHH, payload: { by: "auto" } })]);
  assert.equal((await c.query("SELECT status FROM parking_sessions WHERE id = $1", [in2.sessionId])).rows[0].status, "open");
});

t("斷網補傳：順序亂掉也會依發生時間處理", async (c) => {
  const p_EEE = rp();
  const { gw } = await paired(c);
  const entry = ev("plate_read", "IN-1", 30, { plate: p_EEE, replayed: true });
  const exitRead = ev("plate_read", "OUT-1", 5, { plate: p_EEE, replayed: true });
  const pass = ev("vehicle_passed", "OUT-1", 4, { plate: p_EEE, replayed: true });
  const res = await ingestEvents(c, gw, [pass, exitRead, entry]);
  assert.deepEqual(res.map((r) => r.status), ["accepted", "accepted", "accepted"]);
  assert.equal(res[2].sessionId, res[0].sessionId);
  const s = await c.query("SELECT status, exit_at IS NOT NULL AS exited FROM parking_sessions WHERE id = $1", [res[2].sessionId]);
  assert.deepEqual(s.rows[0], { status: "closed", exited: true });
  const rep = await c.query("SELECT bool_and(is_replayed) AS r FROM device_events WHERE event_uid = ANY($1)", [[entry.uid, exitRead.uid, pass.uid]]);
  assert.equal(rep.rows[0].r, true);
});

t("事件檢查：未來時間、不存在的車道、格式錯誤會被拒絕，不影響同批其他事件", async (c) => {
  const p_FFF = rp(), p_GGG = rp();
  const { gw } = await paired(c);
  const future = { ...ev("plate_read", "IN-1", 0, { plate: p_FFF }), occurredAt: new Date(Date.now() + 3_600_000).toISOString() };
  const res = await ingestEvents(c, gw, [future, ev("plate_read", "IN-9", 0, { plate: p_FFF }), { ...ev("plate_read", "IN-1", 0), plate: "" }, ev("plate_read", "IN-1", 1, { plate: p_GGG })]);
  assert.deepEqual(res.map((r) => r.status), ["rejected", "rejected", "rejected", "accepted"]);
  assert.match(res[0].error!, /未來/);
});

t("遠端開閘：後台下指令 → 工控機取回 → 回報執行；逾時指令不會派送", async (c) => {
  const { gw } = await paired(c);
  const cmd = await requestGateCommand(c, { siteCode: "TXG001", laneCode: "OUT-1", reasonCode: "intercom_request",
    requestedByEmail: "ops@example.com", requestedRole: "hq_ops", idempotencyKey: randomUUID() });
  assert.equal((await heartbeat(c, gw, {})).pendingCommands, 1);
  const got = await takeCommands(c, gw);
  assert.equal(got.length, 1);
  assert.equal(got[0].laneCode, "OUT-1");
  assert.equal((await takeCommands(c, gw)).length, 0, "同一指令只派送一次");
  assert.equal(await commandResult(c, gw, cmd.id, { ok: true, detail: "relay IO1" }), true);
  assert.equal(await commandResult(c, gw, cmd.id, { ok: true }), false, "不能重複回報");
  const old = await requestGateCommand(c, { siteCode: "TXG001", laneCode: "OUT-1", reasonCode: "intercom_request",
    requestedByEmail: "ops@example.com", requestedRole: "hq_ops", idempotencyKey: randomUUID() });
  await c.query("UPDATE gate_commands SET expires_at = now() - interval '1 second', created_at = now() - interval '1 minute' WHERE id = $1", [old.id]);
  assert.equal((await takeCommands(c, gw)).length, 0);
  const s = await c.query("SELECT status FROM gate_commands WHERE id = $1", [old.id]);
  assert.equal(s.rows[0].status, "expired");
});

t("出口等待付款：付款完成後重新確認就放行（不建立事件）", async (c) => {
  const { gw } = await paired(c);
  const plate = rp();
  const [inn] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 50, { plate })]);
  const { exitDecision } = await import("../../src/lib/edge/service");
  const before = await c.query("SELECT count(*)::int n FROM device_events");
  assert.deepEqual((await exitDecision(c, gw, { laneCode: "OUT-1", plate })).decision, { action: "pay", amount: await feeFor(c, 50), reason: "unpaid" });
  await c.query("UPDATE parking_sessions SET status = 'paid', total_charged = 60 WHERE id = $1", [inn.sessionId]);
  await c.query("INSERT INTO exit_authorizations (session_id, site_id, plate_no, source, valid_until) VALUES ($1, $2, $3, 'payment', now() + interval '15 minutes')",
    [inn.sessionId, SITE, plate.replace("-", "")]);
  assert.deepEqual((await exitDecision(c, gw, { laneCode: "OUT-1", plate })).decision, { action: "open", reason: "paid" });
  const afterN = await c.query("SELECT count(*)::int n FROM device_events");
  assert.equal(afterN.rows[0].n, before.rows[0].n);
  await assert.rejects(exitDecision(c, gw, { laneCode: "IN-1", plate }), /只能查詢出口/);
});

t("月租：啟用日前、未付款不算月租；同一合約第二台車以臨停計費", async (c) => {
  const { gw } = await paired(c);
  const p1 = rp(), p2 = rp(), p3 = rp();
  const plan = (await c.query("INSERT INTO monthly_plans (site_id, name, plan_type, monthly_price) VALUES ($1, '測試共用', 'shared', 2200) RETURNING id", [SITE])).rows[0].id;
  const cu = (await c.query("INSERT INTO customers (display_name, phone) VALUES ('測試', '0912000000') RETURNING id")).rows[0].id;
  const mk = async (no: string, plates: string[], status: string, pay: string, activates: string) => {
    const id = (await c.query(
      `INSERT INTO monthly_contracts (site_id, plan_id, customer_id, contract_no, starts_on, ends_on, status, activates_on, payment_status)
       VALUES ($1, $2, $3, $4, current_date - 5, current_date + 25, $5, ${activates}, $6) RETURNING id`, [SITE, plan, cu, no, status, pay])).rows[0].id;
    for (const p of plates) {
      const v = (await c.query("INSERT INTO vehicles (plate_no) VALUES ($1) RETURNING id", [p.replace("-", "")])).rows[0].id;
      await c.query("INSERT INTO contract_vehicles VALUES ($1, $2)", [id, v]);
    }
  };
  await mk(`T-${randomUUID()}`, [p1, p2], "active", "paid", "current_date - 5");
  await mk(`T-${randomUUID()}`, [p3], "active", "paid", "current_date + 2");   // 還沒到啟用日
  const [a] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 60, { plate: p1 })]);
  assert.deepEqual(a.decision, { action: "open", reason: "monthly" });
  const [b] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 45, { plate: p2 })]);
  assert.deepEqual(b.decision, { action: "open", reason: "entry" }, "第二台以臨停進場");
  const [bx] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p2 })]);
  assert.deepEqual(bx.decision, { action: "pay", amount: await feeFor(c, 45), reason: "unpaid" }, "第二台出場照臨停收費");
  const [ax] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p1 })]);
  assert.deepEqual(ax.decision, { action: "open", reason: "monthly" });
  const [d] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 5, { plate: p3 })]);
  assert.deepEqual(d.decision, { action: "open", reason: "entry" }, "未到啟用日以臨停進場");
  const cfg = await getConfig(c, gw);
  const wl = cfg.monthlyWhitelist.map((m) => m.plate);
  assert.ok(wl.includes(p1.replace("-", "")) && !wl.includes(p3.replace("-", "")));
  await assert.rejects(c.query("UPDATE monthly_contracts SET payment_status = 'unpaid' WHERE contract_no LIKE 'T-%' AND status = 'active'"), /monthly_paid_before_active/);
});

t("即時影像快照：沒人看不收；有人看時工控機會收到車道代碼、上傳後後台讀得到最新一張", async (c) => {
  const { gw } = await paired(c);
  const lane = (await c.query("SELECT id FROM lanes WHERE site_id = $1 AND code = 'IN-1'", [SITE])).rows[0].id as string;
  await c.query("UPDATE lanes SET live_view_until = NULL WHERE site_id = $1", [SITE]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, 1)]);
  assert.deepEqual(await liveLaneCodes(c, gw), []);
  assert.equal(await saveSnapshot(c, gw, "IN-1", jpg, new Date()), "not_watching");
  assert.equal(await watchLane(lane, c), null, "後台第一次讀：還沒有畫面");
  assert.deepEqual(await liveLaneCodes(c, gw), ["IN-1"]);
  assert.equal(await saveSnapshot(c, gw, "NOPE", jpg, new Date()), "not_found");
  assert.equal(await saveSnapshot(c, gw, "IN-1", jpg, new Date()), "ok");
  const got = await watchLane(lane, c);
  assert.ok(got && got.jpeg.equals(jpg));
  // 覆蓋寫入，只留一張
  await saveSnapshot(c, gw, "IN-1", Buffer.concat([jpg, Buffer.from([9])]), new Date());
  assert.equal((await c.query("SELECT count(*)::int n FROM lane_snapshots WHERE lane_id = $1", [lane])).rows[0].n, 1);
  // 過了 20 秒沒人看：工控機不再收到
  await c.query("UPDATE lanes SET live_view_until = now() - interval '1 minute' WHERE id = $1", [lane]);
  assert.deepEqual(await liveLaneCodes(c, gw), []);
});

t("顯示板：設定檔帶預設文字；後台儲存後版本＋1、工控機拿到新文字；滿位不開閘不建立紀錄", async (c) => {
  const { gw } = await paired(c);
  const cfg = await getConfig(c, gw);
  assert.equal(cfg.display.totalSpaces, 30);
  assert.deepEqual(cfg.display.texts.entry_idle, ["空位 {剩餘}", "", ""]);
  assert.equal(cfg.display.fullBlocksEntry, false);

  const texts = structuredClone(cfg.display.texts);
  texts.entry_car = ["{車牌}", "您好", ""];
  assert.equal(await saveDisplay(c, "TXG001", { texts, monthlyReserve: 5, reserveFrom: "17:30", reserveUntil: "08:00", fullBlocksEntry: true }, "nobody@example.com"), true);
  const gw2 = (await authenticateById(c, gw.id))!;
  assert.equal(gw2.configVersion, gw.configVersion + 1);
  const cfg2 = await getConfig(c, gw2);
  assert.deepEqual(cfg2.display.texts.entry_car, ["{車牌}", "您好", ""]);
  assert.equal(cfg2.display.monthlyReserve, 5);
  assert.equal(cfg2.display.reserveUntil, "08:00");

  const plate = rp();
  const [r] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 1, { plate, confidence: 0.95, payload: { refused: "full" } })]);
  assert.equal(r.status, "accepted");
  assert.deepEqual(r.decision, { action: "hold", reason: "full" });
  const n = await c.query("SELECT count(*)::int n FROM parking_sessions WHERE plate_no = $1", [plate.replace("-", "")]);
  assert.equal(n.rows[0].n, 0);
});

async function authenticateById(c: pg.PoolClient, id: string): Promise<Gateway | null> {
  const r = (await c.query(
    "SELECT g.id, g.site_id, g.config_version, s.code, s.org_id FROM edge_gateways g JOIN sites s ON s.id = g.site_id WHERE g.id = $1", [id])).rows[0];
  return r ? { id: r.id, siteId: r.site_id, siteCode: r.code, orgId: r.org_id, configVersion: Number(r.config_version) } : null;
}

t("總車位：後台和顯示板設定一起改，工控機設定檔跟著變", async (c) => {
  const { gw } = await paired(c);
  const cfg = await getConfig(c, gw);
  assert.equal(await saveDisplay(c, "TXG001", { texts: cfg.display.texts, monthlyReserve: 3, reserveFrom: "17:30", reserveUntil: "08:00", fullBlocksEntry: false }, "nobody@example.com", 15), true);
  const gw2 = (await authenticateById(c, gw.id))!;
  assert.equal(gw2.configVersion, gw.configVersion + 1);
  const cfg2 = await getConfig(c, gw2);
  assert.equal(cfg2.display.totalSpaces, 15);
  assert.equal(cfg2.display.monthlyReserve, 3);
});

t("管理人員車輛：入出場自動開閘、不收費、不算場內車數；加入名單時已在場的臨停改特殊通行（12/25）", async (c) => {
  const { addStaffVehicle, removeStaffVehicle, listStaffVehicles } = await import("../../src/lib/staffVehicles");
  const p = rp(), q = rp();
  const { gw } = await paired(c);
  const norm = (x: string) => x.replace("-", "");
  // 先以臨停入場，再加入名單 → 改為特殊通行
  const [inQ] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 30, { plate: q })]);
  assert.deepEqual(await addStaffVehicle(c, { siteCode: "TXG001", plate: q, label: "CEO", actor: "test" }), { ok: true });
  assert.equal((await c.query("SELECT session_type FROM parking_sessions WHERE id = $1", [inQ.sessionId])).rows[0].session_type, "exempt");
  assert.equal((await addStaffVehicle(c, { siteCode: "TXG001", plate: q, label: "", actor: "test" })).ok, false, "重複加入擋下");
  assert.equal((await addStaffVehicle(c, { siteCode: "TXG001", plate: "AB", label: "", actor: "test" })).ok, false, "車牌格式");

  await addStaffVehicle(c, { siteCode: "TXG001", plate: p, label: "", actor: "test" });
  const [inn] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 1, { plate: p })]);
  assert.deepEqual(inn.decision, { action: "open", reason: "staff" });
  const cfg = await getConfig(c, gw);
  assert.ok(!cfg.openSessions.some((s) => s.plate === norm(p) || s.plate === norm(q)), "不算場內車數");
  assert.ok(cfg.monthlyWhitelist.some((m) => m.plate === norm(p)), "斷網、滿位時工控機照樣開閘");
  // 剛進場 1 分鐘就出場也開閘（不受迴轉規則限制）、不收費
  const [out] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p })]);
  assert.deepEqual(out.decision, { action: "open", reason: "staff" });
  assert.equal(out.amount, 0);
  // 查不到入場紀錄也放行
  await c.query("UPDATE parking_sessions SET status = 'closed', exit_at = now() WHERE id = $1", [inn.sessionId]);
  const [none] = await ingestEvents(c, gw, [ev("plate_read", "OUT-1", 0, { plate: p })]);
  assert.deepEqual(none.decision, { action: "open", reason: "staff" });
  // 移除後照一般臨停
  const v = (await listStaffVehicles("TXG001", c)).find((x) => x.plate === p)!;
  assert.equal(await removeStaffVehicle(c, { siteCode: "TXG001", id: v.id, actor: "test" }), true);
  const [again] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 0, { plate: p })]);
  assert.deepEqual(again.decision, { action: "open", reason: "entry" });
});

t("場內監視器：工控機回報後自動建立；按「開始看」才要求畫面；只收正在看的監視器（12/25 南屯錄影機）", async (c) => {
  const { reportCameras, watchCamera } = await import("../../src/lib/edge/live");
  const { gw } = await paired(c);
  await reportCameras(c, gw, [{ code: "cam-1", name: "場內監視器" }, { code: "BAD", name: "x" }]);
  const cam = (await c.query("SELECT id, code, name FROM site_cameras WHERE site_id = $1", [SITE])).rows;
  assert.deepEqual(cam.map((x) => [x.code, x.name]), [["CAM-1", "場內監視器"]]);
  assert.ok(!(await liveLaneCodes(c, gw)).includes("CAM-1"), "沒人看就不傳");
  assert.equal(await saveSnapshot(c, gw, "CAM-1", Buffer.from("jpg"), new Date()), "not_watching");
  assert.equal(await watchCamera(cam[0].id, c), null, "第一次還沒畫面");
  assert.ok((await liveLaneCodes(c, gw)).includes("CAM-1"));
  assert.equal(await saveSnapshot(c, gw, "CAM-1", Buffer.from("jpg"), new Date()), "ok");
  assert.equal((await watchCamera(cam[0].id, c))?.jpeg.toString(), "jpg");
  assert.equal(await saveSnapshot(c, gw, "CAM-9", Buffer.from("jpg"), new Date()), "not_found");
});

const photo = async (c: pg.PoolClient, gw: Gateway, eventUid: string) => {
  for (const kind of ["plate", "full"] as const) await recordImage(c, gw, { eventUid, kind, storagePath: `local:${eventUid}.${kind}`, bytes: 10, sha256: "x" });
};

t("出場照片：柵欄打開結束紀錄時，照片取自同一台車最後一次出口讀牌", async (c) => {
  const { gw } = await paired(c);
  const plate = rp();
  const inn = ev("plate_read", "IN-1", 8, { plate, confidence: 0.9 });
  const early = ev("plate_read", "OUT-1", 4, { plate, confidence: 0.9 });
  const out = ev("plate_read", "OUT-1", 2, { plate, confidence: 0.9 });
  const other = ev("plate_read", "OUT-1", 1.5, { plate: rp(), confidence: 0.9 });
  const [r] = await ingestEvents(c, gw, [inn, early, out, other]);
  for (const e of [inn, early, out, other]) await photo(c, gw, e.uid);
  assert.deepEqual((await getSessionDetail(["TXG001"], r.sessionId!, c))!.photos.map((p) => p.side), ["entry", "entry"], "還沒出場不列出場照片");
  await ingestEvents(c, gw, [ev("gate_opened", "OUT-1", 1, { plate, sessionId: r.sessionId })]);
  const d = (await getSessionDetail(["TXG001"], r.sessionId!, c))!;
  assert.equal(d.status, "closed");
  assert.deepEqual(d.photos.filter((p) => p.side === "exit").map((p) => p.kind).sort(), ["full", "plate"]);
  assert.equal(await photoPath(["TXG001"], r.sessionId!, "exit", "full", c), `local:${out.uid}.full`);
  assert.equal(await photoPath(["TXG001"], r.sessionId!, "entry", "full", c), `local:${inn.uid}.full`);
  assert.equal(await photoPath(["TXG002"], r.sessionId!, "exit", "full", c), null, "別站看不到");
});

t("出場照片：場內迴轉、出場很久以前的讀牌都不算；人工出場也找得到剛才的讀牌", async (c) => {
  const { gw } = await paired(c);
  const plate = rp();
  const uturn = ev("plate_read", "OUT-1", 9, { plate, confidence: 0.9 });
  const [r, u] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 10, { plate, confidence: 0.9 }), uturn]);
  assert.deepEqual(u.decision, { action: "hold", reason: "just_entered" });
  await photo(c, gw, uturn.uid);
  const close = (min: number) => c.query("UPDATE parking_sessions SET status = 'closed', exit_at = $2 WHERE id = $1", [r.sessionId, ago(min)]);
  await close(1);
  assert.equal(await photoPath(["TXG001"], r.sessionId!, "exit", "full", c), null, "場內迴轉不是出場");

  const p2 = rp();
  const read = ev("plate_read", "OUT-1", 60, { plate: p2, confidence: 0.9 });
  const [s2] = await ingestEvents(c, gw, [ev("plate_read", "IN-1", 120, { plate: p2, confidence: 0.9 }), read]);
  await photo(c, gw, read.uid);
  await c.query("UPDATE parking_sessions SET status = 'closed', exit_at = $2 WHERE id = $1", [s2.sessionId, ago(5)]);
  assert.equal(await photoPath(["TXG001"], s2.sessionId!, "exit", "full", c), null, "超過 30 分鐘的讀牌不算");
  await c.query("UPDATE parking_sessions SET exit_at = $2 WHERE id = $1", [s2.sessionId, ago(50)]);
  assert.equal(await photoPath(["TXG001"], s2.sessionId!, "exit", "full", c), `local:${read.uid}.full`);
});

t("車牌相機斷線：工控機回報斷線／恢復事件；斷線超過 1 分鐘寄信一次，恢復再寄（12/28）", async (c) => {
  const { checkCameraOffline } = await import("../../src/lib/alerts/cameraOffline");
  const { gw } = await paired(c);
  await c.query("UPDATE lanes SET camera_alerted_at = NULL");
  await c.query("UPDATE edge_gateways SET last_seen_at = now() WHERE id = $1", [gw.id]);
  const mails: string[] = [];
  const send = async (m: { subject: string }) => { mails.push(m.subject); return true; };
  // 斷線 30 秒：還不寄
  await ingestEvents(c, gw, [{ ...ev("device_fault", "IN-1", 0), occurredAt: new Date(Date.now() - 30_000).toISOString() }]);
  await checkCameraOffline(c as never, send);
  assert.equal(mails.length, 0);
  // 斷線 2 分鐘：寄一次，再檢查不重寄
  await ingestEvents(c, gw, [{ ...ev("device_fault", "IN-1", 0), occurredAt: new Date(Date.now() - 120_000).toISOString() }]);
  const later = new Date(Date.now() + 60_000);
  await checkCameraOffline(c as never, send, later);
  await checkCameraOffline(c as never, send, later);
  assert.equal(mails.filter((m) => m.includes("相機斷線")).length, 1, mails.join("\n"));
  // 恢復 → 寄已恢復
  await ingestEvents(c, gw, [{ ...ev("device_recovered", "IN-1", 0), occurredAt: new Date(Date.now() + 90_000).toISOString() }]);
  await checkCameraOffline(c as never, send, new Date(Date.now() + 120_000));
  assert.ok(mails.some((m) => m.includes("相機已恢復")), mails.join("\n"));
  const { listLiveLanes } = await import("../../src/lib/lanesDb");
  void listLiveLanes;
});
