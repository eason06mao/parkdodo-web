// 後台「用 Google 登入」＋帳號權限（真實資料）
// - ID token 檢查（iss／aud／exp／nonce／email_verified）、登入暫存簽章
// - 有 DATABASE_URL 時：第一個管理員自動建立 → 開通員工 → 員工登入 → 換 Google 帳號被擋 → 改角色 → 停用 → 不能停用最後一位管理員
import assert from "node:assert/strict";
import { after, test } from "node:test";

process.env.AUTH_SECRET = "test-auth-secret-0123456789-abcdefghijklmnop";
process.env.ADMIN_GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.ADMIN_GOOGLE_CLIENT_SECRET = "test-secret";
process.env.AUTH_BOOTSTRAP_ADMINS = "Boss@Example.com";

const G = () => import("../../src/lib/accounts/google");

const jwt = (p: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(p)).toString("base64url")}.y`;
const good = { iss: "https://accounts.google.com", aud: process.env.ADMIN_GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, nonce: "n1", email_verified: true, email: "Boss@Example.com", sub: "g-boss", name: "老闆" };

test("ID token：正確的才接受，Email 轉小寫", async () => {
  const g = await G();
  assert.deepEqual(g.parseIdToken(jwt(good), "n1"), { sub: "g-boss", email: "boss@example.com", name: "老闆" });
  assert.throws(() => g.parseIdToken(jwt({ ...good, aud: "other" }), "n1"));
  assert.throws(() => g.parseIdToken(jwt({ ...good, iss: "evil.com" }), "n1"));
  assert.throws(() => g.parseIdToken(jwt({ ...good, exp: 1 }), "n1"));
  assert.throws(() => g.parseIdToken(jwt(good), "other-nonce"));
  assert.throws(() => g.parseIdToken(jwt({ ...good, email_verified: false }), "n1"), /尚未驗證/);
});

test("登入暫存：簽章被改就無效", async () => {
  const g = await G();
  const { cookie, state } = g.newGoogleState("/console/accounts");
  assert.deepEqual(g.readGoogleState(cookie), state);
  const [body, sig] = cookie.split(".");
  assert.equal(g.readGoogleState(`${body}x.${sig}`), null);
  assert.equal(g.readGoogleState(undefined), null);
  assert.match(g.googleAuthorizeUrl(state, "https://admin.parkdodo.tw/api/auth/google/callback"), /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?.*scope=openid\+email\+profile/);
});

const url = process.env.DATABASE_URL;
const skip = !url && "未設定 DATABASE_URL";

test("資料庫流程：管理員 → 開通 → 登入 → 改角色 → 停用", { skip }, async () => {
  const g = await G();
  const { pool } = await import("../../src/lib/db");
  const admin = await import("../../src/lib/accounts/admin");
  const { sessionUser } = await import("../../src/lib/accounts/server");
  const db = pool();
  // 可重複執行：清掉上次測試留下的帳號
  const T = "('boss@example.com','wang@example.com','stranger@example.com','fin@example.com','x@example.com')";
  const ids = `(SELECT id FROM users WHERE email IN ${T})`;
  await db.query(`DELETE FROM user_sessions WHERE user_id IN ${ids}`);
  await db.query(`ALTER TABLE user_role_bindings DISABLE TRIGGER USER`);
  await db.query(`DELETE FROM user_role_bindings WHERE user_id IN ${ids} OR granted_by IN ${ids}`);
  await db.query(`ALTER TABLE user_role_bindings ENABLE TRIGGER USER`);
  await db.query(`UPDATE users SET invited_by = NULL WHERE invited_by IN ${ids}`);
  await db.query(`DELETE FROM users WHERE email IN ${T}`);

  // 1. 未開通的 Email 不能登入
  await assert.rejects(g.loginWithGoogle({ sub: "g-x", email: "stranger@example.com" }, {}), /還沒有開通/);

  // 2. 第一個管理員（AUTH_BOOTSTRAP_ADMINS）自動建立
  const boss = await g.loginWithGoogle({ sub: "g-boss", email: "boss@example.com", name: "老闆" }, { ip: "1.2.3.4" });
  const bossUser = await sessionUser(boss.token);
  assert.ok(bossUser && bossUser.isHq);
  assert.equal(bossUser.label, "總部管理員");

  // 3. 開通沙鹿現場值班
  const site = (await admin.staffSites())[0];
  assert.ok(site, "要有站點");
  const inv = await admin.inviteStaff(boss.userId, { name: "值班小王", email: "Wang@Example.com", role: "hq_support", siteCode: site.code });
  await assert.rejects(admin.inviteStaff(boss.userId, { name: "重複", email: "wang@example.com", role: "hq_support" }), /已經開通/);
  await assert.rejects(admin.inviteStaff(boss.userId, { name: "財務", email: "fin@example.com", role: "hq_finance", siteCode: site.code }), /全部站點/);
  let list = await admin.listStaffAccounts();
  assert.equal(list.find((a) => a.id === inv.id)?.status, "invited");

  // 4. 員工第一次登入 → 啟用、綁定 Google；只看得到自己的站
  const wang = await g.loginWithGoogle({ sub: "g-wang", email: "wang@example.com" }, {});
  const wangUser = await sessionUser(wang.token);
  assert.ok(wangUser && !wangUser.isHq, "只管單站的人不算總部全區");
  assert.equal(wangUser.label, "現場值班");
  list = await admin.listStaffAccounts();
  assert.equal(list.find((a) => a.id === inv.id)?.status, "active");
  assert.equal(list.find((a) => a.id === inv.id)?.googleLinked, true);

  // 5. 同一個 Email 換別的 Google 帳號 → 擋下；重設後可以
  await assert.rejects(g.loginWithGoogle({ sub: "g-other", email: "wang@example.com" }, {}), /另一個 Google 帳號/);
  await admin.updateStaff(boss.userId, inv.id, { action: "reset_google" });
  assert.equal(await sessionUser(wang.token), null, "重設後原本的登入失效");
  const wang2 = await g.loginWithGoogle({ sub: "g-other", email: "wang@example.com" }, {});

  // 6. 改角色 → 原登入失效；新角色生效
  await admin.updateStaff(boss.userId, inv.id, { action: "role", role: "hq_ops", siteCode: null });
  assert.equal(await sessionUser(wang2.token), null);
  const wang3 = await g.loginWithGoogle({ sub: "g-other", email: "wang@example.com" }, {});
  assert.equal((await sessionUser(wang3.token))?.label, "營運主管");

  // 7. 員工不能管帳號；管理員不能改自己、不能停用最後一位管理員
  await assert.rejects(admin.inviteStaff(inv.id, { name: "x", email: "x@example.com", role: "hq_support" }), /只有總部管理員/);
  await assert.rejects(admin.updateStaff(boss.userId, boss.userId, { action: "disable" }), /自己/);
  await admin.updateStaff(boss.userId, inv.id, { action: "role", role: "hq_admin" });
  const wang4 = await g.loginWithGoogle({ sub: "g-other", email: "wang@example.com" }, {});
  await admin.updateStaff(wang4.userId, boss.userId, { action: "disable" }); // 還有小王這位管理員，可以停
  await assert.rejects(g.loginWithGoogle({ sub: "g-boss", email: "boss@example.com" }, {}), /已停用/);
  await admin.updateStaff(wang4.userId, boss.userId, { action: "enable" });
  await admin.updateStaff(boss.userId, inv.id, { action: "disable" });
  assert.equal(await sessionUser(wang4.token), null, "停用後立即登出");
  await assert.rejects(g.loginWithGoogle({ sub: "g-other", email: "wang@example.com" }, {}), /已停用/);

  // 8. 稽核紀錄
  const n = (await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'account.%' OR action = 'auth.login_google'")).rows[0].n;
  assert.ok(n >= 10, `稽核紀錄 ${n} 筆`);
});

after(async () => { if (url) { const { pool } = await import("../../src/lib/db"); await pool().end(); } });
