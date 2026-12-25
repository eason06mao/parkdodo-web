// 停車繳費（雲端資料庫）：查詢應付金額 → 建立付款訂單 → 金流付款頁 → 金流通知入帳 → 建立出場授權。
// 「哪一家金流」由付款介面（./provider）決定；這裡只處理跟金流無關的停車繳費規則。
// 規則：
//   1. 金額一律由雲端計算；報價 10 分鐘有效，逾時重新計算。
//   2. 入帳只依「驗證通過」的金流背景通知或交易查詢結果；導回頁面只用來顯示。
//   3. 同一張訂單重複通知只處理一次（payment_orders 鎖定＋狀態判斷）。
//   4. 付款成功：訂單 paid、停車紀錄累計已收、建立出場授權（寬限時間內可離場）、建立待開立的發票紀錄（開立主體＝該站統編）、
//      通知工控機重新下載名單。
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { exitCheck, planAt, quote } from "../billing/fee";
import { pool, tx } from "../db";
import { currentSchedule, displayPlate, normalizePlate } from "../edge/service";
import { issueInvoices } from "../einvoice/issuer";
import type { InvoiceChoice } from "../invoice";
import { MAX_CANDIDATES, maskPlate, matchPlates, normalizeQuery } from "./plateSearch";
import { maskPayuniRaw } from "./payuni/provider";
import { activeProvider, providerById, type CheckoutNext, type OrderOutcome, type PaymentProvider } from "./provider";

export class PayError extends Error {
  /** orderNo：擋下時是哪一筆付款在進行中（繳費頁用來提供「改用其他付款方式」） */
  constructor(message: string, public status = 422, public code = "invalid", public orderNo?: string) { super(message); }
}

export const QUOTE_TTL_MIN = 10;

/** photo：繳費頁認車用照片網址（入場時拍的車牌＋車頭）；沒有照片為 null */
interface QuoteBase { plate: string; siteName: string; entryAt: string; minutes: number; photo: string | null }
export type QuoteResult =
  | ({ kind: "pay"; quoteId: string; amount: number; expiresAt: string; overstay: boolean } & QuoteBase)
  | ({ kind: "monthly" } & QuoteBase)
  | ({ kind: "free"; validUntil: string } & QuoteBase)
  | ({ kind: "paid"; validUntil: string } & QuoteBase);

/** 只輸入數字或車牌有誤差時，讓車主從候選車中選（車牌部分遮蔽） */
export interface Candidate { ref: string; plate: string; entryAt: string; minutes: number; photo: string | null }
export type SearchResult = QuoteResult | { kind: "choose"; siteName: string; mode: "digits" | "fuzzy"; candidates: Candidate[] };

const OPEN_STATUSES = "('open','paid','exiting','exception')";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const photoUrl = (sessionId: string) => `/api/pay/photo?s=${sessionId}`;
// 照片：入場事件有「車牌＋車頭」或車牌特寫才算有照片
const HAS_PHOTO_SQL = `EXISTS (SELECT 1 FROM event_images i WHERE i.event_uid = s.entry_event_uid AND i.kind IN ('full','front','plate'))`;

interface SiteRow { id: string; org_id: string; code: string; name: string; invoice_seller_tax_id: string | null; invoice_seller_name: string | null }

async function siteByCode(c: Pick<PoolClient, "query">, code: string): Promise<SiteRow> {
  const r = (await c.query("SELECT id, org_id, code, name, invoice_seller_tax_id, invoice_seller_name FROM sites WHERE code = $1", [code])).rows[0];
  if (!r) throw new PayError("找不到這個停車場。", 404, "site_not_found");
  return r;
}

const minutesBetween = (a: string | Date, b: string | Date) => Math.max(0, Math.floor((new Date(b).getTime() - new Date(a).getTime()) / 60_000));

/** 車主輸入完整車牌：找出在場紀錄並計算應付金額（臨停才建立報價） */
export async function quoteByPlate(siteCode: string, rawPlate: string, now = new Date()): Promise<QuoteResult> {
  const plate = normalizePlate(rawPlate);
  if (plate.length < 4) throw new PayError("請輸入完整車牌。", 422, "invalid_plate");
  return tx(async (c) => {
    const site = await siteByCode(c, siteCode);
    const id = (await c.query(`SELECT id FROM parking_sessions WHERE site_id = $1 AND plate_no = $2 AND status IN ${OPEN_STATUSES}`, [site.id, plate])).rows[0]?.id;
    if (!id) throw new PayError("找不到這台車的入場紀錄，請確認車牌，或按出口的對講機求助。", 404, "no_session");
    return quoteSession(c, site, id, now);
  });
}

/** scope：要搜尋的場站代號。繳費頁共用入口（12/17 業主決定「不分南屯、沙鹿」）一次查所有自營站。 */
export type SiteScope = string | string[];
const scopeCodes = (s: SiteScope) => (Array.isArray(s) ? s : [s]);

async function siteById(c: Pick<PoolClient, "query">, id: string): Promise<SiteRow> {
  return (await c.query("SELECT id, org_id, code, name, invoice_seller_tax_id, invoice_seller_name FROM sites WHERE id = $1", [id])).rows[0];
}

/**
 * 繳費頁搜尋：完整車牌（可省略 -）直接報價；只打數字或車牌有辨識誤差時，回傳候選車讓車主選。
 * 候選只露出部分車牌，並以車牌＋車頭照片給車主確認。
 * 完整車牌同時出現在兩個站（例如前一站的紀錄沒結束）時，也讓車主看照片選。
 */
export async function searchByPlate(scope: SiteScope, input: string, now = new Date()): Promise<SearchResult> {
  if (normalizeQuery(input).length < 3) throw new PayError("請輸入完整車牌，或車牌上的 4 個數字。", 422, "invalid_plate");
  const codes = scopeCodes(scope);
  return tx(async (c) => {
    if (codes.length === 1) await siteByCode(c, codes[0]);   // 單一站：站不存在要明確告知
    const rows = (await c.query(
      `SELECT s.id, s.plate_no, s.entry_at, s.site_id, t.name AS site_name, ${HAS_PHOTO_SQL} AS has_photo
         FROM parking_sessions s JOIN sites t ON t.id = s.site_id
        WHERE t.code = ANY($1) AND s.status IN ${OPEN_STATUSES}`, [codes])).rows as
      { id: string; plate_no: string; entry_at: Date; site_id: string; site_name: string; has_photo: boolean }[];
    const m = matchPlates(input, [...new Set(rows.map((r) => r.plate_no))])!;
    const hits = m.plates.flatMap((p) => rows.filter((r) => r.plate_no === p));
    if (m.mode === "exact" && hits.length === 1) return quoteSession(c, await siteById(c, hits[0].site_id), hits[0].id, now);
    if (hits.length === 0) {
      throw new PayError(m.mode === "digits"
        ? `找不到車牌有「${normalizeQuery(input)}」的車，請改輸入完整車牌，或按出口的對講機求助。`
        : "找不到這台車的入場紀錄，請確認車牌，或按出口的對講機求助。", 404, "no_session");
    }
    if (hits.length > MAX_CANDIDATES) throw new PayError("符合的車太多，請輸入完整車牌。", 422, "too_many");
    const candidates = hits.map((r) => {
      const entryAt = new Date(r.entry_at).toISOString();
      return { ref: r.id, plate: maskPlate(r.plate_no), entryAt, minutes: minutesBetween(entryAt, now), photo: r.has_photo ? photoUrl(r.id) : null };
    });
    const names = [...new Set(hits.map((r) => r.site_name))];
    return { kind: "choose", siteName: names.length === 1 ? names[0] : "", mode: m.mode === "exact" ? "fuzzy" : m.mode, candidates };
  });
}

/** 車主從候選中點選自己的車（ref 必須是 scope 內的場站） */
export async function quoteBySessionRef(scope: SiteScope, ref: string, now = new Date()): Promise<QuoteResult> {
  if (!UUID_RE.test(ref)) throw new PayError("找不到這台車，請重新查詢。", 404, "no_session");
  return tx(async (c) => {
    const r = (await c.query(
      "SELECT t.id FROM parking_sessions s JOIN sites t ON t.id = s.site_id WHERE s.id = $1 AND t.code = ANY($2)", [ref, scopeCodes(scope)])).rows[0];
    if (!r) throw new PayError("找不到這台車，請重新查詢。", 404, "no_session");
    return quoteSession(c, await siteById(c, r.id), ref, now);
  });
}

async function quoteSession(c: PoolClient, site: SiteRow, sessionId: string, now: Date): Promise<QuoteResult> {
  {
    const s = (await c.query(
      `SELECT s.*, ${HAS_PHOTO_SQL} AS has_photo FROM parking_sessions s WHERE s.id = $1 AND s.site_id = $2 AND s.status IN ${OPEN_STATUSES} FOR UPDATE`,
      [sessionId, site.id])).rows[0];
    if (!s) throw new PayError("找不到這台車的入場紀錄，請重新查詢，或按出口的對講機求助。", 404, "no_session");
    const plate = s.plate_no as string;
    const entryAt = new Date(s.entry_at).toISOString();
    const base = { plate: displayPlate(plate), siteName: site.name, entryAt, minutes: minutesBetween(entryAt, now), photo: s.has_photo ? photoUrl(s.id) : null };
    if (s.session_type !== "transient") return { kind: "monthly", ...base };

    const rate = await currentSchedule(c, site.id, new Date(entryAt));
    if (!rate) throw new PayError("這個停車場還沒有設定費率，請按出口對講機。", 503, "no_rate");
    const paid = Number(s.total_charged);
    const auth = (await c.query(
      "SELECT valid_from, valid_until FROM exit_authorizations WHERE session_id = $1 AND status IN ('active','expired') ORDER BY valid_from DESC LIMIT 1",
      [s.id])).rows[0];

    let amount: number;
    let overstay = false;
    if (auth || paid > 0) {
      const paidAt = auth ? new Date(auth.valid_from).toISOString() : entryAt;
      const chk = exitCheck(rate.schedule, { entryAt, paidAt, paidAmount: paid }, now.toISOString());
      if (chk.allow) {
        const validUntil = auth ? new Date(auth.valid_until).toISOString()
          : new Date(Date.parse(paidAt) + planAt(rate.schedule, entryAt).plan.exitGraceMinutes * 60_000).toISOString();
        return { kind: "paid", ...base, validUntil };
      }
      amount = chk.extra;
      overstay = true;
    } else {
      amount = quote(rate.schedule, entryAt, now.toISOString()).amount;
      if (amount === 0) {
        // 免費時間到期點：入場 + freeMinutes；超過就從入場起算收費
        const freeMin = planAt(rate.schedule, entryAt).plan.freeMinutes;
        return { kind: "free", ...base, validUntil: new Date(Date.parse(entryAt) + freeMin * 60_000).toISOString() };
      }
    }

    await c.query("UPDATE parking_fee_quotes SET status = 'superseded' WHERE session_id = $1 AND status = 'active'", [s.id]);
    const expiresAt = new Date(now.getTime() + QUOTE_TTL_MIN * 60_000);
    const q = await c.query(
      `INSERT INTO parking_fee_quotes (session_id, fee_rate_version_id, calculated_until, gross_amount, payable_amount, breakdown, expires_at)
       VALUES ($1, $2, $3, $4, $4, $5, $6) RETURNING id`,
      [s.id, rate.id, now, amount, JSON.stringify({ overstay, paidBefore: paid }), expiresAt]);
    return { kind: "pay", ...base, quoteId: q.rows[0].id, amount, expiresAt: expiresAt.toISOString(), overstay };
  }
}

/** 訂單編號：PD＋站點縮寫（南屯 NT、沙鹿 SL）＋時間＋亂數，≤ 25 字、只有英數（統一金流限制）。TapPay、光貿後台一看就知道是哪一站 */
const SITE_TAG: Record<string, string> = { TXG001: "NT", TXG002: "SL" };
const newOrderNo = (siteCode = "") => `PD${SITE_TAG[siteCode] ?? ""}${Date.now().toString(36).toUpperCase()}${randomBytes(4).toString("hex").toUpperCase()}`;

/** 建立付款訂單，回傳繳費頁下一步（例如送到金流付款頁的表單）。同一台車有付款進行中時不重複建立（避免重複扣款）。 */
export async function checkout(a: {
  quoteId: string; invoice: InvoiceChoice; memberId: string | null; origin: string; now?: Date;
}): Promise<{ orderNo: string; amount: number; provider: string } & CheckoutNext> {
  if (!/^[0-9a-f-]{36}$/.test(a.quoteId)) throw new PayError("報價不存在，請重新查詢。", 404, "quote_not_found");
  const now = a.now ?? new Date();
  await settlePendingBeforeRetry(a.quoteId);
  return tx(async (c) => {
    const q = (await c.query(
      `SELECT q.*, s.site_id, s.org_id, s.plate_no, s.id AS sid FROM parking_fee_quotes q JOIN parking_sessions s ON s.id = q.session_id
       WHERE q.id = $1 FOR UPDATE OF q`, [a.quoteId])).rows[0];
    if (!q) throw new PayError("報價不存在，請重新查詢。", 404, "quote_not_found");
    if (q.status !== "active" || new Date(q.expires_at) <= now) throw new PayError("金額已更新，請重新查詢。", 409, "quote_expired");
    const amount = Number(q.payable_amount);
    if (amount <= 0) throw new PayError("這次停車不需要付款。", 409, "nothing_to_pay");
    const site = (await c.query("SELECT id, org_id, code, name FROM sites WHERE id = $1", [q.site_id])).rows[0] as SiteRow;

    const provider = activeProvider();
    if (!provider.account(site.code)) throw new PayError("這個停車場的線上付款還沒開通，請按出口對講機。", 503, "payment_not_configured");

    // 進行中的訂單：還沒到期就請車主回原本的付款頁；已到期的標為逾期
    const active = (await c.query(
      "SELECT order_no, status, expires_at FROM payment_orders WHERE session_id = $1 AND status IN ('created','pending','unknown') FOR UPDATE",
      [q.sid])).rows[0];
    if (active) {
      if (active.status === "unknown" || new Date(active.expires_at) > now) {
        throw new PayError("這台車有一筆付款正在確認中，請稍候 1～2 分鐘再試；若已扣款請勿重複付款。", 409, "payment_in_progress", active.order_no);
      }
      await c.query("UPDATE payment_orders SET status = 'expired', updated_at = now() WHERE order_no = $1", [active.order_no]);
    }

    const account = await providerAccount(c, site, provider);
    const orderNo = newOrderNo(site.code);
    const expiresAt = new Date(now.getTime() + QUOTE_TTL_MIN * 60_000);
    await c.query(
      `INSERT INTO payment_orders (order_no, session_id, site_id, org_id, quote_id, provider_account_id, channel, amount, idempotency_key,
         status, expires_at, plate_no, invoice_request, member_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'pay_web', $7, $1, 'pending', $8, $9, $10, $11)`,
      [orderNo, q.sid, site.id, site.org_id, q.id, account, amount, expiresAt, q.plate_no, JSON.stringify(a.invoice), a.memberId]);
    await c.query("UPDATE parking_fee_quotes SET status = 'used' WHERE id = $1", [q.id]);
    await c.query(
      "INSERT INTO payment_transactions (payment_order_id, kind, amount, result_status) SELECT id, 'create', $2, 'pending' FROM payment_orders WHERE order_no = $1",
      [orderNo, amount]);

    const next = provider.startCheckout({
      orderNo, amount, siteCode: site.code, siteName: site.name, plateDisplay: displayPlate(q.plate_no),
      origin: a.origin, expireSec: QUOTE_TTL_MIN * 60,
    });
    return { orderNo, amount, provider: provider.id, ...next };
  });
}

/**
 * 車主重新付款時（例如在付款頁按「上一頁」），同一台車還有未到期的付款訂單：先向「建立那筆訂單的金流」查詢。
 *   已付款 → 入帳並告訴車主已經付過；失敗、未付款、查無交易 → 把舊訂單標為逾期，讓車主重新付款；
 *   查詢失敗或結果不明 → 維持擋下（寧可請車主稍候，也不要重複扣款）。
 *   例外：TapPay 訂單從沒送出過扣款（只打開付款頁就返回）→ 直接作廢，不受 TapPay 查詢結果影響。
 */
async function settlePendingBeforeRetry(quoteId: string) {
  const r = (await pool().query(
    `SELECT o.order_no, o.amount, o.status, s.code, pa.provider FROM parking_fee_quotes q JOIN payment_orders o ON o.session_id = q.session_id
     JOIN sites s ON s.id = o.site_id LEFT JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
     WHERE q.id = $1 AND q.status = 'active' AND q.expires_at > now()      -- 只有真的要建立新訂單時才處理
       AND o.status IN ('created','pending') AND o.expires_at > now()`, [quoteId])).rows[0];
  if (!r) return;
  if (r.provider === "tappay" && await expireUnchargedTappayOrder(r.order_no)) return;
  const provider = providerById(r.provider);
  if (!provider?.account(r.code)) return;   // 那一家已經沒有設定：維持擋下，等到期
  let found;
  try {
    found = await provider.query(r.code, r.order_no, Number(r.amount));
  } catch (e) {
    console.warn("[pay retry] 查詢失敗或資料不符，維持擋下", r.order_no, e instanceof Error ? e.message : e);
    return;
  }
  if (found) {
    const { outcome, raw } = found;
    if (outcome.kind === "paid") {
      await applyOutcome(r.order_no, outcome, "query", raw);
      throw new PayError("這台車剛才已經付款完成，不用再付。請在 15 分鐘內出場。", 409, "already_paid");
    }
    if (outcome.kind === "unknown") return;
    if (outcome.kind === "failed") { await applyOutcome(r.order_no, outcome, "query", raw); return; }
  }
  // 查無交易（付款頁沒建立成功）或還沒付款（車主離開付款頁）：舊訂單作廢，可以重新付款
  await pool().query("UPDATE payment_orders SET status = 'expired', updated_at = now() WHERE order_no = $1 AND status IN ('created','pending')", [r.order_no]);
}

/**
 * TapPay 的扣款一定由我們的伺服器送出，送出前會先登記「charging」（chargeOrder）。
 * 沒有這筆登記＝車主只打開過付款頁、從沒按付款 → 不可能扣到款，直接作廢，不必問 TapPay。
 * 先鎖住訂單、再另外查登記：chargeOrder 也鎖同一列，所以不會「這邊作廢、那邊同時扣款」；
 * 作廢後舊付款頁再按付款會被擋下（訂單不是 pending）。
 */
async function expireUnchargedTappayOrder(orderNo: string): Promise<boolean> {
  return tx(async (c) => {
    const o = (await c.query("SELECT id, status FROM payment_orders WHERE order_no = $1 FOR UPDATE", [orderNo])).rows[0];
    if (!o || !["created", "pending"].includes(o.status)) return false;
    const charging = await c.query(
      "SELECT 1 FROM payment_transactions WHERE payment_order_id = $1 AND kind = 'create' AND result_status = 'charging' LIMIT 1", [o.id]);
    if (charging.rowCount) return false;
    await c.query("UPDATE payment_orders SET status = 'expired', updated_at = now() WHERE id = $1", [o.id]);
    return true;
  });
}

/** 可以中途放棄、改用其他方式的付款：跳到 App 付款的電子支付 */
const ABANDONABLE = new Set(["linepay", "jkopay"]);

export type AbandonResult = "released" | "paid" | "not_wallet" | "check_failed" | "not_found";

/**
 * 車主在街口／LINE Pay 沒付完、回來想改用信用卡（12/25 南屯實測：要等 1～2 分鐘才能重付）。
 * 先向 TapPay 查這筆：已付款 → 入帳（告訴車主不用再付）；其餘（處理中、沒付、查無）→ 作廢這筆，馬上可以重新付款。
 * 查詢失敗 → 維持擋下（不確定時寧可請車主稍候）。
 * 信用卡 3D 驗證中的訂單不能用這個放棄（銀行頁可能已送出授權）。
 * 萬一作廢後街口又付款成功：照樣入帳，並寄信提醒可能重複付款，請到 TapPay 後台退款（notifyIfDuplicate）。
 */
export async function abandonWalletAttempt(orderNo: string): Promise<AbandonResult> {
  if (!/^PD[A-Z0-9]{8,23}$/.test(orderNo)) return "not_found";
  const r = (await pool().query(
    `SELECT o.id, o.order_no, o.amount, o.status, s.code, pa.provider,
       (SELECT raw_payload->>'method' FROM payment_transactions t WHERE t.payment_order_id = o.id AND t.kind = 'create'
          AND t.result_status = 'charging' ORDER BY t.created_at DESC LIMIT 1) AS method,
       EXISTS (SELECT 1 FROM payment_transactions t WHERE t.payment_order_id = o.id AND t.kind = 'create' AND t.result_status = 'charging') AS charged
     FROM payment_orders o JOIN sites s ON s.id = o.site_id LEFT JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
     WHERE o.order_no = $1`, [orderNo])).rows[0];
  if (!r) return "not_found";
  if (r.status === "paid") return "paid";
  if (!["created", "pending", "unknown"].includes(r.status)) return "released";
  if (r.provider !== "tappay") return "not_wallet";
  if (!r.charged) return (await expireUnchargedTappayOrder(orderNo)) ? "released" : "not_wallet";
  if (!ABANDONABLE.has(String(r.method ?? ""))) return "not_wallet";
  const provider = providerById("tappay");
  if (!provider?.account(r.code)) return "check_failed";
  let found;
  try {
    found = await provider.query(r.code, orderNo, Number(r.amount));
  } catch (e) {
    console.warn("[pay abandon] 查詢失敗，維持擋下", orderNo, e instanceof Error ? e.message : e);
    return "check_failed";
  }
  if (found?.outcome.kind === "paid") {
    await applyOutcome(orderNo, found.outcome, "query", found.raw);
    return "paid";
  }
  return tx(async (c) => {
    const o = (await c.query("SELECT id, status FROM payment_orders WHERE order_no = $1 FOR UPDATE", [orderNo])).rows[0];
    if (o.status === "paid") return "paid" as const;
    if (["created", "pending", "unknown"].includes(o.status)) {
      await c.query("UPDATE payment_orders SET status = 'expired', updated_at = now() WHERE id = $1", [o.id]);
      await c.query(
        `UPDATE payment_transactions SET result_status = 'abandoned'
          WHERE payment_order_id = $1 AND kind = 'create' AND result_status = 'charging'`, [o.id]);
    }
    return "released" as const;
  });
}

/** 同一次停車有兩筆付款成功（放棄的街口後來又付成功）：寄信提醒到 TapPay 後台退款。不自動退款。 */
async function notifyIfDuplicate(orderNo: string) {
  const r = (await pool().query(
    `SELECT o.plate_no, o.amount, s.name,
       (SELECT string_agg(p.order_no || '（' || p.amount || ' 元，' || COALESCE(p.method, '') || '）', '、' ORDER BY p.paid_at)
          FROM payment_orders p WHERE p.session_id = o.session_id AND p.status = 'paid' AND p.id <> o.id
           AND p.paid_at > now() - interval '6 hours') AS others
     FROM payment_orders o JOIN sites s ON s.id = o.site_id WHERE o.order_no = $1`, [orderNo])).rows[0];
  if (!r?.others) return;
  const { sendAlertMail } = await import("../alerts/mailer");
  await sendAlertMail({
    subject: `⚠️ ParkDodo 可能重複付款：${displayPlate(r.plate_no ?? "")}`,
    text: `${r.name} ${displayPlate(r.plate_no ?? "")} 同一次停車有兩筆付款成功：\n`
      + `・${orderNo}（${r.amount} 元）\n・${r.others}\n\n`
      + `通常是車主在街口／LINE Pay 沒等結果就改用其他方式，之後原本那筆又付款成功。請確認後到 TapPay 後台退掉其中一筆（每日對帳會自動作廢發票）。`,
  });
}

/** 金流商店帳號（payment_provider_accounts）：依環境變數自動登記，只存商店代號與金鑰的參照名稱 */
async function providerAccount(c: PoolClient, site: SiteRow, provider: PaymentProvider): Promise<string> {
  const acc = provider.account(site.code)!;
  const r = await c.query(
    `INSERT INTO payment_provider_accounts (owner_org_id, provider, environment, merchant_no, credentials_ref, status)
     VALUES ($1, $2, $3, $4, $5, 'active')
     ON CONFLICT (provider, environment, merchant_no) DO UPDATE SET credentials_ref = EXCLUDED.credentials_ref, status = 'active' RETURNING id`,
    [site.org_id, provider.id, acc.env, acc.merchantNo, acc.credentialsRef]);
  return r.rows[0].id;
}

/** 依付款結果更新訂單（金流背景通知或交易查詢）。重複通知只處理一次。 */
export async function applyOutcome(orderNo: string, outcome: OrderOutcome, source: "webhook" | "query", raw: Record<string, unknown>) {
  const r = await applyOutcomeTx(orderNo, outcome, source, raw);
  // 付款成功：馬上開電子發票（失敗不影響付款結果，每分鐘排程會再試）
  if (r.status === "paid" && !r.duplicate) {
    await issueInvoices({ orderNo }).catch((e) => console.error("[einvoice]", orderNo, e));
    await notifyIfDuplicate(orderNo).catch((e) => console.error("[pay duplicate check]", orderNo, e));
  }
  return r;
}

function applyOutcomeTx(orderNo: string, outcome: OrderOutcome, source: "webhook" | "query", raw: Record<string, unknown>) {
  return tx(async (c) => {
    const o = (await c.query("SELECT * FROM payment_orders WHERE order_no = $1 FOR UPDATE", [orderNo])).rows[0];
    if (!o) throw new PayError("訂單不存在。", 404, "order_not_found");
    const tradeNo = outcome.kind === "paid" ? outcome.tradeNo : null;
    const inserted = await c.query(
      `INSERT INTO payment_transactions (payment_order_id, kind, provider_txn_id, amount, result_status, signature_valid, raw_payload)
       VALUES ($1, $2, $3, $4, $5, true, $6) ON CONFLICT DO NOTHING RETURNING id`,
      [o.id, source, tradeNo, outcome.kind === "paid" ? outcome.amount : null, outcome.kind, JSON.stringify(raw)]);
    if (o.status === "paid") return { status: "paid" as const, duplicate: inserted.rowCount === 0 };

    if (outcome.kind === "paid") {
      await markPaid(c, o, outcome);
      return { status: "paid" as const, duplicate: false };
    }
    const next = outcome.kind === "failed" ? "failed" : "unknown";
    // 已逾期的訂單收到「失敗」維持逾期；其餘照結果更新
    if (!(o.status === "expired" && next === "failed")) {
      await c.query("UPDATE payment_orders SET status = $2, updated_at = now() WHERE id = $1", [o.id, next]);
    }
    return { status: next, duplicate: false };
  });
}

async function markPaid(c: PoolClient, o: Record<string, unknown>, p: Extract<OrderOutcome, { kind: "paid" }>) {
  await c.query("UPDATE payment_orders SET status = 'paid', paid_at = now(), method = $2, updated_at = now() WHERE id = $1", [o.id, p.paymentType || null]);
  const s = (await c.query("SELECT * FROM parking_sessions WHERE id = $1 FOR UPDATE", [o.session_id])).rows[0];
  await c.query(
    `UPDATE parking_sessions SET total_charged = total_charged + $2,
       status = CASE WHEN status IN ('open','exception') THEN 'paid' ELSE status END, updated_at = now() WHERE id = $1`,
    [s.id, p.amount]);

  // 出場授權：從現在起寬限時間內可離場（車已離場的訂單不建立）
  if (["open", "paid", "exiting", "exception"].includes(s.status)) {
    const rate = await currentSchedule(c, s.site_id, new Date(s.entry_at));
    const grace = rate ? planAt(rate.schedule, new Date(s.entry_at).toISOString()).plan.exitGraceMinutes : 15;
    await c.query("UPDATE exit_authorizations SET status = 'expired' WHERE session_id = $1 AND status = 'active'", [s.id]);
    await c.query(
      `INSERT INTO exit_authorizations (session_id, site_id, plate_no, source, payment_order_id, valid_from, valid_until)
       VALUES ($1, $2, $3, 'payment', $4, now(), now() + make_interval(mins => $5))`,
      [s.id, s.site_id, s.plate_no, o.id, grace]);
    await c.query("UPDATE edge_gateways SET config_version = config_version + 1 WHERE site_id = $1 AND status <> 'retired'", [s.site_id]);
  }

  // 待開立發票（開立主體＝該站統編；TapPay 付款由 einvoice/issuer 向光貿開立）
  const site = (await c.query("SELECT org_id, invoice_seller_tax_id, invoice_seller_name FROM sites WHERE id = $1", [s.site_id])).rows[0];
  const inv = (o.invoice_request ?? { kind: "member" }) as InvoiceChoice;
  const company = inv.kind === "company";
  await c.query(
    `INSERT INTO invoice_records (payment_order_id, issuer_org_id, issuer_tax_id, issuer_name, invoice_type, buyer_tax_id, buyer_name,
       carrier_type, donation_code, delivery, amount, idempotency_key, member_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (idempotency_key) DO NOTHING`,
    [o.id, site.org_id, site.invoice_seller_tax_id, site.invoice_seller_name, company ? "b2b" : "b2c",
     company ? inv.taxId : null, company ? (inv.title || inv.taxId) : null,
     inv.kind === "member" ? "member" : inv.kind === "mobile" ? "mobile_barcode" : "none",
     inv.kind === "donate" ? inv.loveCode : null,
     inv.kind === "donate" ? "donation" : company || inv.kind === "email" ? "email" : inv.kind === "paper" ? "paper_print" : "carrier",
     p.amount, `inv-${o.order_no}`, o.member_id ?? null]);
}

export interface OrderView {
  orderNo: string; status: string; amount: number; plate: string; siteCode: string; siteName: string;
  paidAt: string | null; exitUntil: string | null; method: string | null;
  /** 付款失敗時：金流回覆的原因、這台車最近 1 小時失敗幾次（給車主換卡或改按對講機的提示） */
  failReason: string | null; recentFailures: number; plateNo: string;
}

export async function getOrder(orderNo: string): Promise<OrderView | null> {
  if (!/^PD[A-Z0-9]{8,23}$/.test(orderNo)) return null;
  const r = (await pool().query(
    `SELECT o.order_no, o.status, o.amount, o.plate_no, o.paid_at, o.method, s.code, s.name,
       (SELECT valid_until FROM exit_authorizations e WHERE e.payment_order_id = o.id ORDER BY created_at DESC LIMIT 1) AS exit_until,
       (SELECT raw_payload->>'Message' FROM payment_transactions t WHERE t.payment_order_id = o.id AND t.result_status = 'failed'
         ORDER BY t.created_at DESC LIMIT 1) AS fail_reason,
       (SELECT count(*) FROM payment_orders f WHERE f.session_id = o.session_id AND f.status IN ('failed','expired')
         AND f.created_at > now() - interval '1 hour') AS recent_failures
     FROM payment_orders o JOIN sites s ON s.id = o.site_id WHERE o.order_no = $1`, [orderNo])).rows[0];
  if (!r) return null;
  return {
    orderNo: r.order_no, status: r.status, amount: Number(r.amount), plate: displayPlate(r.plate_no ?? ""), siteCode: r.code, siteName: r.name,
    paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null, exitUntil: r.exit_until ? new Date(r.exit_until).toISOString() : null, method: r.method,
    failReason: r.fail_reason ?? null, recentFailures: Number(r.recent_failures ?? 0), plateNo: r.plate_no ?? "",
  };
}

/** 結果還沒確定的訂單：向建立這筆訂單的金流查詢一次並更新（付款完成頁輪詢時、或背景排程使用） */
export async function refreshOrder(orderNo: string): Promise<OrderView | null> {
  const o = await getOrder(orderNo);
  if (!o || !["pending", "unknown", "created"].includes(o.status)) return o;
  const r = (await pool().query(
    `SELECT o.amount, pa.provider FROM payment_orders o LEFT JOIN payment_provider_accounts pa ON pa.id = o.provider_account_id
     WHERE o.order_no = $1`, [orderNo])).rows[0];
  const provider = r && providerById(r.provider);
  if (!provider?.account(o.siteCode)) return o;
  const found = await provider.query(o.siteCode, orderNo, Number(r.amount));
  if (!found) return o;
  if (found.outcome.kind === "paid" || found.outcome.kind === "failed") await applyOutcome(orderNo, found.outcome, "query", found.raw);
  return getOrder(orderNo);
}

/** 統一金流資料存進 raw_payload 前遮掉敏感欄位（舊名稱，保留給既有程式使用） */
export const maskRaw = maskPayuniRaw;
