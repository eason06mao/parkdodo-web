// npm run test:accounts — 後台個人帳號：密碼雜湊、兩步驟驗證碼（RFC 6238 標準測試值）、金鑰加密；
// 有 DATABASE_URL 時再測完整流程：建立第一個管理員 → 登入 → 驗證碼 → 角色載入 → 鎖定 → 登出
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  base32Decode, base32Encode, hashPassword, newTotpSecret, openSecret, otpauthUri, passwordProblem,
  sealSecret, totpAt, verifyPassword, verifyTotp,
} from "../../src/lib/accounts/crypto";

const AUTH = "test-auth-secret-0123456789-abcdefghijklmnop";

test("密碼：至少 12 字、雜湊可驗證、錯誤密碼不通過", async () => {
  assert.ok(passwordProblem("short"));
  assert.equal(passwordProblem("a-long-enough-pass"), null);
  const h = await hashPassword("a-long-enough-pass");
  assert.match(h, /^scrypt\$15\$8\$1\$/);
  assert.equal(await verifyPassword("a-long-enough-pass", h), true);
  assert.equal(await verifyPassword("a-long-enough-pasS", h), false);
  assert.equal(await verifyPassword("anything", null), false);
});

test("兩步驟驗證碼：RFC 6238 標準測試值", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(base32Decode(secret).toString(), "12345678901234567890");
  assert.equal(totpAt(secret, Math.floor(59 / 30)), "287082");
  assert.equal(totpAt(secret, Math.floor(1111111109 / 30)), "081804");
  assert.equal(totpAt(secret, Math.floor(1234567890 / 30)), "005924");
  // 容許前後 30 秒；更遠就不行
  const t = 1234567890_000;
  assert.equal(verifyTotp(secret, "005924", t), Math.floor(1234567890 / 30));
  assert.notEqual(verifyTotp(secret, "005924", t + 30_000), null);
  assert.equal(verifyTotp(secret, "005924", t + 90_000), null);
  assert.equal(verifyTotp(secret, "12345", t), null);
  assert.match(otpauthUri(newTotpSecret(), "a@b.tw"), /^otpauth:\/\/totp\/ParkDodo%3Aa%40b\.tw\?secret=[A-Z2-7]+&issuer=ParkDodo/);
});

test("驗證金鑰加密：換登入金鑰就解不開", () => {
  const s = newTotpSecret();
  const sealed = sealSecret(s, AUTH);
  assert.ok(sealed.startsWith("enc:v1:") && !sealed.includes(s));
  assert.equal(openSecret(sealed, AUTH), s);
  assert.throws(() => openSecret(sealed, AUTH + "x"));
});

const url = process.env.DATABASE_URL;
const skip = !url && "未設定 DATABASE_URL";

test("資料庫流程：建立管理員 → 登入 → 驗證碼 → 角色 → 鎖定 → 登出", { skip }, async () => {
  process.env.AUTH_SECRET = AUTH;
  process.env.AUTH_ACCOUNTS = "on";
  const { pool } = await import("../../src/lib/db");
  const srv = await import("../../src/lib/accounts/server");
  const email = `owner.${Date.now()}@example.com`;
  // 這個測試資料庫可能已經有別的測試建立的帳號：先清掉密碼，模擬「還沒有可登入帳號」
  await pool().query("UPDATE users SET password_hash = NULL WHERE password_hash IS NOT NULL");
  assert.equal(await srv.canSetupFirstAdmin(), true);

  const secret = newTotpSecret();
  const code = () => totpAt(secret, Math.floor(Date.now() / 30000));
  await assert.rejects(srv.setupFirstAdmin({ name: "業主", email, password: "short", totpSecret: secret, code: code() }), /12/);
  await assert.rejects(srv.setupFirstAdmin({ name: "業主", email, password: "correct-horse-battery", totpSecret: secret, code: "000000" }), /驗證碼/);
  await srv.setupFirstAdmin({ name: "業主", email, password: "correct-horse-battery", totpSecret: secret, code: code() });
  assert.equal(await srv.canSetupFirstAdmin(), false);
  await assert.rejects(srv.setupFirstAdmin({ name: "x", email: "x@example.com", password: "correct-horse-battery", totpSecret: secret, code: code() }), /已經有/);

  // 資料庫裡的驗證金鑰是加密的
  const row = (await pool().query("SELECT mfa_secret_ref, password_hash FROM users WHERE email = $1", [email])).rows[0];
  assert.ok(row.mfa_secret_ref.startsWith("enc:v1:") && row.password_hash.startsWith("scrypt$"));

  await assert.rejects(srv.loginWithPassword(email, "wrong-password-1", {}), /帳號或密碼錯誤/);
  await assert.rejects(srv.loginWithPassword("nobody@example.com", "whatever-12345", {}), /帳號或密碼錯誤/);
  const { token } = await srv.loginWithPassword(email.toUpperCase(), "correct-horse-battery", { ip: "1.2.3.4" });
  assert.equal(await srv.sessionUser(token), null, "還沒輸入驗證碼不能用後台");
  // 建立帳號時用過的那組驗證碼不能再用（同一個 30 秒內）
  await assert.rejects(srv.verifyMfa(token, code()), /驗證碼不正確/);
  await pool().query("UPDATE users SET mfa_last_step = mfa_last_step - 5 WHERE email = $1", [email]);
  await srv.verifyMfa(token, code());
  const u = await srv.sessionUser(token);
  assert.ok(u && u.isHq && u.email === email && u.name === "業主");
  assert.equal(u!.bindings[0].role, "hq_admin");
  assert.equal(u!.bindings[0].orgId, "org-hq");
  const { can } = await import("../../src/lib/permissions");
  assert.equal(can(u!, "site.view"), true);
  const { actorEmail } = await import("../../src/lib/actor");
  assert.equal(actorEmail(u!, { ADMIN_GATE: "x" }), email);

  // 驗證碼錯 5 次：這次登入作廢
  const s2 = await srv.loginWithPassword(email, "correct-horse-battery", {});
  for (let i = 0; i < 4; i++) await assert.rejects(srv.verifyMfa(s2.token, "000000"), /驗證碼不正確/);
  await assert.rejects(srv.verifyMfa(s2.token, "000000"), /重新輸入帳號密碼/);
  await assert.rejects(srv.verifyMfa(s2.token, code()), /逾時/);

  // 密碼錯 5 次：鎖 15 分鐘（正確密碼也不行）
  for (let i = 0; i < 5; i++) await assert.rejects(srv.loginWithPassword(email, "wrong-password-1", {}), /帳號或密碼錯誤/);
  await assert.rejects(srv.loginWithPassword(email, "correct-horse-battery", {}), /鎖定/);
  await pool().query("UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE email = $1", [email]);

  // 停用帳號：已登入的立即失效
  await pool().query("UPDATE users SET status = 'disabled' WHERE email = $1", [email]);
  assert.equal(await srv.sessionUser(token), null);
  await pool().query("UPDATE users SET status = 'active' WHERE email = $1", [email]);
  assert.ok(await srv.sessionUser(token));
  await srv.logout(token);
  assert.equal(await srv.sessionUser(token), null);
});

test("模式開關：要同時有 AUTH_ACCOUNTS=on 與夠長的 AUTH_SECRET", async () => {
  const { accountsMode } = await import("../../src/lib/accounts/server");
  assert.equal(accountsMode({}), false);
  assert.equal(accountsMode({ AUTH_ACCOUNTS: "on" }), false);
  assert.equal(accountsMode({ AUTH_ACCOUNTS: " on ", AUTH_SECRET: AUTH }), true);
  assert.equal(accountsMode({ AUTH_ACCOUNTS: "off", AUTH_SECRET: AUTH }), false);
});

after(async () => { if (url) { const { pool } = await import("../../src/lib/db"); await pool().end().catch(() => {}); } });
