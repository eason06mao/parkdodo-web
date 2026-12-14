// 後台帳號的密碼雜湊、兩步驟驗證（TOTP）、驗證碼金鑰加密。只用 Node 內建 crypto，不另外裝套件。
//   密碼：scrypt（N=2^15, r=8, p=1，64 bytes），格式 scrypt$15$8$1$<salt base64>$<hash base64>
//   TOTP：RFC 6238（SHA-1、30 秒、6 位數），容許前後各 1 個時間窗（手機時間誤差）
//   驗證碼金鑰存資料庫前用 AES-256-GCM 加密，金鑰由 AUTH_SECRET 推導（AUTH_SECRET 只放 Secret Manager）
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual, type BinaryLike, type ScryptOptions } from "node:crypto";

const scryptAsync = (pw: BinaryLike, salt: BinaryLike, len: number, opt: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scrypt(pw, salt, len, opt, (e, k) => (e ? reject(e) : resolve(k))));

const N_LOG2 = 15, R = 8, P = 1, KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

export const MIN_PASSWORD = 12;

export function passwordProblem(pw: string, email?: string): string | null {
  if (pw.length < MIN_PASSWORD) return `密碼至少 ${MIN_PASSWORD} 個字。`;
  if (pw.length > 200) return "密碼太長。";
  if (/^(.)\1+$/.test(pw)) return "密碼不能是同一個字重複。";
  if (email && pw.toLowerCase().includes(email.split("@")[0].toLowerCase())) return "密碼不能包含帳號名稱。";
  if (["123456789012", "password1234", "qwertyuiop12", "parkdodo1234"].includes(pw.toLowerCase())) return "這個密碼太常見，請換一個。";
  return null;
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw.normalize("NFKC"), salt, KEYLEN, { N: 2 ** N_LOG2, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N_LOG2}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string | null | undefined): Promise<boolean> {
  const parts = (stored ?? "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    // 沒有密碼的帳號也做一次運算，避免用回應時間判斷帳號是否存在
    await scryptAsync(pw, "x", KEYLEN, { N: 2 ** N_LOG2, r: R, p: P, maxmem: MAXMEM });
    return false;
  }
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, "base64");
  const key = await scryptAsync(pw.normalize("NFKC"), Buffer.from(salt, "base64"), expected.length,
    { N: 2 ** Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// ---------- TOTP ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("驗證金鑰格式錯誤");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpAt(secretB32: string, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32Decode(secretB32)).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}

/** 驗證 6 位數驗證碼；回傳通過的時間窗編號（用來擋同一組驗證碼重複使用），不通過回傳 null */
export function verifyTotp(secretB32: string, code: string, now = Date.now()): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const step = Math.floor(now / 30_000);
  for (const d of [0, -1, 1]) {
    const expected = Buffer.from(totpAt(secretB32, step + d));
    if (timingSafeEqual(expected, Buffer.from(c))) return step + d;
  }
  return null;
}

export function otpauthUri(secretB32: string, email: string, issuer = "ParkDodo") {
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${email}`)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// ---------- 驗證碼金鑰加密 ----------
function keyFrom(secret: string) {
  if (secret.length < 32) throw new Error("AUTH_SECRET 至少 32 個字元");
  return createHash("sha256").update(`pd-mfa:${secret}`).digest();
}

export function sealSecret(plain: string, authSecret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFrom(authSecret), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `enc:v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${ct.toString("base64")}`;
}

export function openSecret(sealed: string, authSecret: string): string {
  const [p0, p1, iv, tag, ct] = sealed.split(":");
  if (p0 !== "enc" || p1 !== "v1") throw new Error("驗證金鑰格式錯誤");
  const d = createDecipheriv("aes-256-gcm", keyFrom(authSecret), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

// ---------- 工作階段 ----------
export const newSessionToken = () => randomBytes(32).toString("base64url");
export const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");
