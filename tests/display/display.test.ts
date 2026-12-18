// npm run test:display — LED 顯示板文字規則、剩餘車位計算
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TEXTS, fill, freeSpaces, inReserveWindow, mergeTexts, textWidth, validateSettings, validateTexts, validateTotalSpaces } from "../../src/lib/display";

const hm = (h: number, m = 0) => h * 60 + m;

test("預設文字都放得下（每行最多 4 個中文字）", () => {
  assert.equal(validateTexts(DEFAULT_TEXTS), null);
  assert.equal(textWidth("測試成功"), 8);
  assert.equal(textWidth("ABC-1234"), 8);
  assert.equal(fill("空位 {剩餘}", { "{剩餘}": "12" }), "空位 12");
});

test("太長、未知的代號、滿位沒有字都會被擋", () => {
  const t = structuredClone(DEFAULT_TEXTS);
  t.entry_car[1] = "歡迎光臨本場";
  assert.match(validateTexts(t)!, /太長/);
  const u = structuredClone(DEFAULT_TEXTS);
  u.exit_paid[1] = "{姓名}";
  assert.match(validateTexts(u)!, /只能使用/);
  const v = structuredClone(DEFAULT_TEXTS);
  v.entry_full = ["", " ", ""];
  assert.match(validateTexts(v)!, /滿位/);
  const w = structuredClone(DEFAULT_TEXTS);
  w.exit_unpaid[1] = "應繳{金額}元";   // 2+4+1... = 4+4+2 = 10
  assert.match(validateTexts(w)!, /太長/);
});

test("舊資料或缺欄位時用預設", () => {
  const m = mergeTexts({ entry_car: ["{車牌}", "您好", ""], exit_paid: "壞資料" });
  assert.deepEqual(m.entry_car, ["{車牌}", "您好", ""]);
  assert.deepEqual(m.exit_paid, DEFAULT_TEXTS.exit_paid);
});

test("出口・沒車：舊資料沒有這一列時預設全空白，可以填字", () => {
  const m = mergeTexts({ entry_idle: ["空位 {剩餘}", "", ""] });
  assert.deepEqual(m.exit_idle, ["", "", ""]);
  m.exit_idle = ["", "謝謝光臨", ""];
  assert.equal(validateTexts(m), null);
  m.exit_idle[1] = "謝謝光臨歡迎再來";
  assert.match(validateTexts(m)!, /出口・沒車.*太長/);
});

test("月租保留時段 17:30–隔天 08:00（跨午夜）", () => {
  assert.equal(inReserveWindow(hm(17, 29), "17:30", "08:00"), false);
  assert.equal(inReserveWindow(hm(17, 30), "17:30", "08:00"), true);
  assert.equal(inReserveWindow(hm(0, 0), "17:30", "08:00"), true);
  assert.equal(inReserveWindow(hm(7, 59), "17:30", "08:00"), true);
  assert.equal(inReserveWindow(hm(8, 0), "17:30", "08:00"), false);
  assert.equal(inReserveWindow(hm(12, 0), "09:00", "18:00"), true);
});

test("剩餘車位：保留時段內扣保留數，時段外只扣在場月租車", () => {
  const base = { total: 30, insideTransient: 20, insideMonthly: 2, monthlyReserve: 8 };
  assert.equal(freeSpaces({ ...base, reserveActive: false }), 8);
  assert.equal(freeSpaces({ ...base, reserveActive: true }), 2);
  assert.equal(freeSpaces({ ...base, insideMonthly: 10, reserveActive: true }), 0);
  assert.equal(freeSpaces({ ...base, insideTransient: 29, reserveActive: true }), 0, "不會變負數");
});

test("保留設定檢查", () => {
  const ok = { monthlyReserve: 5, reserveFrom: "17:30", reserveUntil: "08:00", fullBlocksEntry: true };
  assert.equal(validateSettings(ok, 30), null);
  assert.match(validateSettings({ ...ok, monthlyReserve: 31 }, 30)!, /不能超過/);
  assert.match(validateSettings({ ...ok, reserveFrom: "25:00" }, 30)!, /格式/);
  assert.match(validateSettings({ ...ok, monthlyReserve: 1.5 }, 30)!, /整數/);
});

test("總車位檢查", () => {
  assert.equal(validateTotalSpaces(15), null);
  assert.match(validateTotalSpaces(0)!, /整數/);
  assert.match(validateTotalSpaces(1.5)!, /整數/);
});
