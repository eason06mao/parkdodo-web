"use client";

// 車主繳費頁（12/18 改版，依設計稿）：一個入口、不分南屯沙鹿。
//   1 輸入車牌 → （只打數字或有誤差時）2 看照片選車 → 3 確認金額＋電子發票 → 付款 → 完成
//   完整車牌只有一台 → 直接到 3；免費時間內／月租／已付款 → 直接顯示結果。
import { useEffect, useState } from "react";
import { isMobileBarcode, validateInvoice, type InvoiceChoice } from "@/lib/invoice";
import type { PublicRates } from "@/lib/billing/publicRate";
import { useTaxName } from "@/lib/useTaxName";
import { TaxHint } from "@/components/TaxHint";
import { TappayCard, type TappaySetup } from "./TappayCard";
import { ABANDON_MESSAGE, SWITCH_HINT, abandonPayment } from "./abandon";
import { ClockIcon, PayShell, ResultView, fmtDateTime, fmtDuration, fmtTime } from "./ui";

type Step = "plate" | "choose" | "confirm" | "card" | "redirect" | "done" | "nopay";
/** 繳費頁的發票分頁（設計稿：手機條碼／統一編號／愛心捐贈／Email） */
type Tab = "mobile" | "company" | "donate" | "email";
const TABS: [Tab, string][] = [["mobile", "手機條碼"], ["company", "統一編號"], ["donate", "愛心捐贈"], ["email", "Email"]];

interface Quote { quoteId: string; plate: string; siteName: string; entryAt: Date; minutes: number; amount: number; expiresAt: Date; overstay: boolean; mock: boolean; photo: string | null }
/** 只打數字或車牌有誤差時的候選車（車牌部分遮蔽） */
interface Candidate { ref: string; plate: string; entryAt: string; minutes: number; photo: string | null }
/** 不用付款的情況：月租車、免費時間內、已付款 */
interface NoPay { kind: "monthly" | "free" | "paid"; plate: string; minutes: number; entryAt?: string; validUntil?: string }

const PREF_KEY = "pd_invoice_pref"; // 車主勾選「下次自動帶入」時，只存在這支手機的瀏覽器，不會上傳

/** 把統一金流的付款表單送出（整頁跳轉到 PAYUNi 付款頁） */
function submitForm(action: string, fields: Record<string, string>) {
  const f = document.createElement("form");
  f.method = "POST"; f.action = action;
  for (const [k, v] of Object.entries(fields)) {
    const i = document.createElement("input");
    i.type = "hidden"; i.name = k; i.value = String(v);
    f.appendChild(i);
  }
  document.body.appendChild(f);
  f.submit();
}

const normalizePlate = (s: string) => s.toUpperCase().replace(/\s/g, "");

/** 付款方式圖示：有官方標誌檔（public/pay-logos/<key>.svg 或 .png）就用圖，沒有就用品牌色字樣 */
const METHOD_BADGE = [
  { name: "信用卡", key: "creditcard", badge: "信用卡", color: "#2F6F6A" },
  { name: "LINE Pay", key: "linepay", badge: "LINE Pay", color: "#06C755", pad: true },
  { name: "街口支付", key: "jkopay", badge: "街口", color: "#E50012" },
  { name: "Apple Pay", key: "applepay", badge: "Apple Pay", color: "#111111" },
  { name: "Google Pay", key: "googlepay", badge: "G Pay", color: "#4285F4" },
];

export function PayFlow({ rates, logoUrl, banner, methodNames, methodLogos = {}, providerLabel, providerNotice }: {
  /** 收費標準（資料庫目前生效的費率，後台改了就跟著變） */
  rates: PublicRates;
  logoUrl: string | null; banner: string | null;
  /** 付款頁會出現的付款方式（依目前使用的金流設定） */
  methodNames: string[];
  /** 已放進 public/pay-logos 的官方標誌：key → 網址 */
  methodLogos?: Record<string, string>;
  /** 目前使用的金流名稱，例：「TapPay」 */
  providerLabel: string;
  /** 金流要求付款頁出現的告知文字（例如 TapPay） */
  providerNotice?: string;
}) {
  const [step, setStep] = useState<Step>("plate");
  /** 這台車所在站的費率（不同站付款後離場時間可能不同） */
  const siteRate = (siteName?: string | null) => (siteName && rates.bySite[siteName]) || rates.common;
  const [viaChoose, setViaChoose] = useState(false);
  const [tappay, setTappay] = useState<TappaySetup | null>(null);
  const [plate, setPlate] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [noPay, setNoPay] = useState<NoPay | null>(null);
  const [candidates, setCandidates] = useState<{ mode: "digits" | "fuzzy"; list: Candidate[] } | null>(null);
  // 從候選中選的車：之後畫面一律顯示遮蔽的車牌（避免只打數字就看到別人的完整車牌）
  const [shownPlate, setShownPlate] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("mobile");
  const [barcode, setBarcode] = useState("");
  /** 手機條碼即時檢查（12/29 業主：打錯要當場提醒，不要只是按不下去） */
  const [barcodeState, setBarcodeState] = useState<"idle" | "checking" | "ok" | "not_found" | "unknown">("idle");
  useEffect(() => {
    if (!isMobileBarcode(barcode)) { setBarcodeState("idle"); return; }
    let alive = true;
    setBarcodeState("checking");
    const t = setTimeout(async () => {
      const r = await fetch(`/api/pay/barcode?code=${encodeURIComponent(barcode)}`).then((x) => x.json()).catch(() => null);
      if (alive) setBarcodeState(r?.status === "ok" || r?.status === "not_found" ? r.status : "unknown");
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [barcode]);
  const [loveCode, setLoveCode] = useState("");
  const [taxId, setTaxId] = useState("");
  const [title, setTitle] = useState("");
  const [email, setEmail] = useState("");
  const taxName = useTaxName(tab === "company" ? taxId : "");
  useEffect(() => { if (taxName.status === "found") setTitle(taxName.name); }, [taxName]);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [orderNo, setOrderNo] = useState("");
  const [info, setInfo] = useState("");
  const [stuckOrder, setStuckOrder] = useState("");   // 同一台車有一筆街口／LINE Pay 沒付完（可放棄改用其他方式）
  const [now, setNow] = useState(() => Date.now());

  // 從付款失敗頁「重新付款」或出口 QR 進來時，網址帶 plate=：自動帶入並查詢
  useEffect(() => {
    let p = "";
    try { p = new URLSearchParams(window.location.search).get("plate") ?? ""; } catch { /* 略過 */ }
    p = p.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (p.length >= 4 && p.length <= 8) { setPlate(p); void fetchQuote(p); }
  }, []);

  // 讀回這支手機上次的發票選擇（舊版的「會員載具」「紙本」不再提供，略過）
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(PREF_KEY) ?? "null") as Record<string, string> | null;
      if (!s?.kind) return;
      if (s.kind === "mobile") { setTab("mobile"); setBarcode(s.barcode ?? ""); }
      if (s.kind === "donate") { setTab("donate"); setLoveCode(s.loveCode ?? ""); }
      if (s.kind === "company") { setTab("company"); setTaxId(s.taxId ?? ""); setTitle(s.title ?? ""); setEmail(s.email ?? ""); }
      if (s.kind === "email") { setTab("email"); setEmail(s.email ?? ""); }
    } catch { /* 無痕模式或被封鎖時略過 */ }
  }, []);

  useEffect(() => {
    if (step !== "confirm") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step]);

  const choice = (): InvoiceChoice => {
    switch (tab) {
      case "mobile": return { kind: "mobile", barcode: barcode.trim().toUpperCase() };
      case "donate": return { kind: "donate", loveCode: loveCode.trim() };
      case "company": return { kind: "company", taxId: taxId.trim(), title: title.trim(), email: email.trim() };
      case "email": return { kind: "email", email: email.trim() };
    }
  };

  /** 向雲端查詢應付金額（不分站） */
  const fetchQuote = async (p: string, ref?: string): Promise<boolean> => {
    setBusy(true);
    const res = await fetch("/api/pay/quote", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(ref ? { ref } : { plate: p }) }).catch(() => null);
    const b = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setError(b?.message ?? "查詢失敗，請再試一次。"); return false; }
    if (b.kind === "choose") {
      setQuote(null); setNoPay(null); setViaChoose(true);
      setCandidates({ mode: b.mode, list: b.candidates });
      setStep("choose");
    } else if (b.kind === "pay") {
      setNoPay(null);
      setQuote({ quoteId: b.quoteId, plate: b.plate, siteName: b.siteName, entryAt: new Date(b.entryAt), minutes: b.minutes, amount: b.amount,
        expiresAt: new Date(b.expiresAt), overstay: !!b.overstay, mock: !!b.mock, photo: b.photo ?? null });
      setStep("confirm");
    } else {
      setQuote(null);
      setNoPay({ kind: b.kind, plate: b.plate, minutes: b.minutes, entryAt: b.entryAt, validUntil: b.validUntil });
      setStep("nopay");
    }
    return true;
  };

  const lookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = normalizePlate(plate);
    const q = p.replace(/[^A-Z0-9]/g, "");
    if (!/^\d{3,4}$/.test(q) && !/^[A-Z0-9]{4,8}$/.test(q)) { setError("請輸入完整車牌（例如 ABC-1234），或車牌上的 4 個數字。"); return; }
    setError(""); setShownPlate(null); setViaChoose(false);
    await fetchQuote(p);
  };

  const restart = () => { setStep("plate"); setCandidates(null); setQuote(null); setNoPay(null); setTappay(null); setError(""); setInfo(""); setStuckOrder(""); setViaChoose(false); };

  const pay = async () => {
    if (!quote) return;
    const c = choice();
    const problem = validateInvoice(c, { paperEnabled: false });
    if (problem) { setError(problem); if (c.kind === "mobile") focusBarcode(); return; }
    if (c.kind === "mobile" && barcodeState === "not_found") { setError("查無此手機條碼，請確認輸入是否正確。"); focusBarcode(); return; }
    if (quote.expiresAt.getTime() < Date.now()) { await fetchQuote(quote.plate); setError("金額已重新計算，請確認後再付款。"); return; }
    setError(""); setStuckOrder(""); setInfo(""); setBusy(true);
    try { if (remember) localStorage.setItem(PREF_KEY, JSON.stringify(c)); else localStorage.removeItem(PREF_KEY); } catch { /* 略過 */ }
    const res = await fetch("/api/pay/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quoteId: quote.quoteId, invoice: c }) }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      setBusy(false);
      if (body?.error === "quote_expired") { await fetchQuote(quote.plate); setError("金額已重新計算，請確認後再付款。"); return; }
      if (body?.error === "already_paid") { await fetchQuote(quote.plate); return; }
      if (body?.error === "payment_in_progress" && typeof body.orderNo === "string") { setStuckOrder(body.orderNo); return; }
      setError(body?.message ?? "目前無法付款，請稍後再試。");
      if (body?.error === "invalid_invoice" && c.kind === "mobile") { setBarcodeState("not_found"); focusBarcode(); }
      return;
    }
    setOrderNo(body.orderNo);
    if (body.mock) { setBusy(false); setStep("redirect"); return; }
    setStep("redirect");
    if (body.kind === "form") submitForm(body.form.action, body.form.fields);   // 跳轉到金流付款頁；付款後回到 /pay/result
    else if (body.kind === "tappay_card") { setBusy(false); setTappay(body.tappay); setStep("card"); }   // 本頁付款（Apple Pay／Google Pay／信用卡）
    else { setBusy(false); setStep("confirm"); setError("目前無法付款，請稍後再試。"); }
  };

  /** 剛才那筆已作廢：重新報價，請車主再按一次付款（報價只能用一次） */
  const afterSwitch = async () => {
    setStuckOrder(""); setTappay(null);
    if (quote && await fetchQuote(quote.plate)) setInfo("已取消剛才的付款，請再按一次「付款」，選擇其他付款方式。");
  };

  /** 放棄沒付完的街口／LINE Pay，重新建立付款（回到選付款方式） */
  const switchMethod = async (stuck: string) => {
    setBusy(true); setError("");
    const r = await abandonPayment(stuck);
    setBusy(false);
    if (r === "released") { await afterSwitch(); return; }
    if (r === "paid") { window.location.assign(`/pay/result?order=${encodeURIComponent(stuck)}`); return; }
    setError(ABANDON_MESSAGE[r]);
  };

  const left = quote ? Math.max(0, Math.floor((quote.expiresAt.getTime() - now) / 1000)) : 0;
  const total = viaChoose ? 3 : 2;
  const back = step === "choose" ? restart
    : step === "confirm" ? (viaChoose && candidates ? () => { setStep("choose"); setError(""); } : restart)
      : undefined;
  const stepText = step === "choose" ? `2 / ${total}` : step === "confirm" ? `${total} / ${total}` : undefined;
  const shell = (children: React.ReactNode) => <PayShell logoUrl={logoUrl} banner={banner} onBack={back} step={stepText}
    hero={step === "plate" ? { title: "停車費線上繳", sub: "輸入車牌，手機付款，出場不用停\n30 秒完成繳費，柵欄自動開啟" } : undefined}>{children}</PayShell>;

  // ===== 不用付款：免費時間內／月租／已付款 =====
  if (step === "nopay" && noPay) {
    const p = shownPlate ?? noPay.plate;
    if (noPay.kind === "free") return shell(
      <ResultView tone="soft" title="目前免費，不用繳費" plate={p} timeLabel="免費到這個時間" time={noPay.validUntil ? fmtTime(noPay.validUntil) : undefined}
        timeNote="請盡速離場，超過後從入場起計費"
        rows={[...(noPay.entryAt ? [["入場時間", fmtTime(noPay.entryAt)] as [string, string]] : [])]} onDone={restart} />);
    if (noPay.kind === "paid") return shell(
      <ResultView tone="done" title="已完成繳費" plate={p} timeLabel="請在這個時間前離場" time={noPay.validUntil ? fmtTime(noPay.validUntil) : undefined}
        timeNote="柵欄會自動開啟，一路順風" rows={[]} onDone={restart} />);
    return shell(
      <ResultView tone="done" title="月租車，不用繳費" plate={p} timeNote="" rows={[["說明", "請直接開到出口，柵欄會自動開啟"]]} onDone={restart} />);
  }

  // ===== 付款完成（本機模擬）；正式付款完成在 /pay/result =====
  if (step === "done" && quote) return shell(
    <ResultView tone="done" title="繳費完成" plate={shownPlate ?? quote.plate} timeLabel="請在這個時間前離場"
      time={fmtTime(new Date(Date.now() + siteRate(quote.siteName).graceMinutes * 60_000))} timeNote="柵欄會自動開啟，一路順風"
      rows={[["已付金額", `${quote.amount} 元`], ["付款時間", fmtTime(new Date())]]} onDone={restart} />);

  return shell(
    <>
      {step === "plate" && (
        <>
          <form onSubmit={lookup} className="pp-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <h2 className="pp-title">輸入車牌</h2>
              <p className="pp-sub">不用打「-」；記不清楚也可以只打 4 個數字。</p>
            </div>
            <div className="pp-plate-frame">
              <label className="pp-plate-tag" htmlFor="plate">車牌號碼</label>
              <input id="plate" className="pp-input pp-input--plate" inputMode="text" autoCapitalize="characters" autoComplete="off" enterKeyHint="search"
                placeholder="ABC-1234" value={plate} onChange={(e) => { setPlate(e.target.value); setError(""); }} />
            </div>
            {error && <p role="alert" className="pp-err">{error}</p>}
            <button type="submit" className="pp-btn" disabled={busy}>{busy ? "查詢中…" : "查詢停車費"}</button>
            <ol className="pp-steps" aria-label="繳費步驟">
              <li><span>1</span>輸入車牌</li><li><span>2</span>確認金額</li><li><span>3</span>付款離場</li>
            </ol>
          </form>
          {methodNames.length > 0 && (
            <section className="pp-card">
              <h2 className="pp-h">多元支付</h2>
              <div className="pp-logos">{methodNames.map((m) => {
                const b = METHOD_BADGE.find((x) => m.startsWith(x.name));
                const src = b && methodLogos[b.key];
                return src
                  ? <span key={m} className={"pp-logo" + ((b as { pad?: boolean }).pad ? " pp-logo--pad" : "")} title={m}><img src={src} alt={m} /></span>
                  : <span key={m} className="pp-logo pp-logo--text" title={m} style={{ background: b?.color ?? "var(--pp-teal)" }}>{b?.badge ?? m}</span>;
              })}</div>
              <p className="pp-fine" style={{ marginTop: 10 }}>本場無現金交易，付款完成後柵欄自動開啟。</p>
            </section>
          )}
        </>
      )}

      {step === "choose" && candidates && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-label="選擇您的車">
          <div>
            <h1 className="pp-title">哪一台是您的車？</h1>
            <p className="pp-sub">
              {candidates.mode === "digits"
                ? `找到 ${candidates.list.length} 台車牌含「${normalizePlate(plate).replace(/[^A-Z0-9]/g, "")}」的車，點您的車就直接繳費。`
                : "找不到完全一樣的車牌，下面是相近的車，請看照片點選。"}
            </p>
          </div>
          {candidates.list.map((c) => (
            <button key={c.ref} type="button" className="pp-car" disabled={busy}
              onClick={() => { setError(""); setShownPlate(c.plate); void fetchQuote("", c.ref); }}>
              <CarPhoto src={c.photo} />
              <span className="pp-car-row"><span className="pp-plate">{c.plate}</span><span className="pp-pick">是這台</span></span>
            </button>
          ))}
          {error && <p role="alert" className="pp-err">{error}</p>}
          <p className="pp-fine" style={{ textAlign: "center" }}>照片是入場時拍的，請認您的車</p>
          <button type="button" className="pp-btn pp-btn--ghost" onClick={restart}>都不是，重新輸入完整車牌</button>
        </section>
      )}

      {step === "confirm" && quote && (
        <>
          <section className="pp-card" aria-label="停車費">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="pp-plate" style={{ fontSize: 24 }}>{shownPlate ?? quote.plate}</span>
              {quote.siteName && <span className="pp-chip pp-chip--site">{quote.siteName}</span>}
            </div>
            <div style={{ marginTop: 10 }}>
              <span className="pp-chip pp-chip--timer" aria-live="polite">
                <ClockIcon size={15} />
                <span>金額保留 <span className="pp-num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>，逾時重新計算</span>
              </span>
            </div>
            {quote.photo && <div style={{ marginTop: 12 }}><CarPhoto src={quote.photo} /></div>}
            <div className="pp-grid2">
              <div><div className="pp-k">停車時間</div><div className="pp-v">{fmtDuration(quote.minutes)}</div></div>
              <div><div className="pp-k">入場時間</div><div className="pp-v">{fmtDateTime(quote.entryAt)}</div></div>
            </div>
            <div className="pp-amount">
              <strong>{quote.overstay ? "超時補繳" : "應繳金額"}</strong>
              <span><b>{quote.amount}</b> 元</span>
            </div>
          </section>

          <section className="pp-card" aria-label="電子發票">
            <h2 className="pp-h">電子發票</h2>
            <div className="pp-tabs" role="group" aria-label="發票方式">
              {TABS.map(([id, label]) => (
                <button key={id} type="button" className="pp-tab" aria-pressed={tab === id} onClick={() => { setTab(id); setError(""); }}>{label}</button>
              ))}
            </div>
            {tab === "mobile" && (
              <div><label className="pp-label" htmlFor="barcode">手機條碼載具</label>
                <input id="barcode" className="pp-input pp-num" placeholder="/ABC+123"
                  style={barcodeBad(barcode, barcodeState) ? { borderColor: "var(--pp-red)", background: "#FEF3F2" } : undefined}
                  aria-invalid={barcodeBad(barcode, barcodeState)} autoCapitalize="characters" autoComplete="off" maxLength={8}
                  value={barcode} aria-describedby="barcode-hint"
                  onChange={(e) => { setBarcode(toHalfWidth(e.target.value).toUpperCase().replace(/\s/g, "")); setError(""); }} />
                <BarcodeHint id="barcode-hint" value={barcode} state={barcodeState} /></div>
            )}
            {tab === "company" && (
              <div style={{ display: "grid", gap: 12 }}>
                <div><label className="pp-label" htmlFor="tax">統一編號</label>
                  <input id="tax" className="pp-input pp-num" inputMode="numeric" maxLength={8} placeholder="8 位數字" value={taxId}
                    onChange={(e) => { setTaxId(e.target.value.replace(/\D/g, "")); setTitle(""); }} aria-describedby="tax-hint" />
                  <TaxHint id="tax-hint" taxId={taxId} state={taxName} /></div>
                {(taxName.status === "not_found" || taxName.status === "error") && (
                  <div><label className="pp-label" htmlFor="buyer-title">公司抬頭（選填）</label>
                    <input id="buyer-title" className="pp-input" autoComplete="organization" maxLength={60} placeholder="沒填時，發票抬頭會用統一編號" value={title}
                      onChange={(e) => setTitle(e.target.value)} /></div>
                )}
                <div><label className="pp-label" htmlFor="email">發票寄送 Email</label>
                  <input id="email" type="email" className="pp-input" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              </div>
            )}
            {tab === "donate" && (
              <div><label className="pp-label" htmlFor="love">愛心碼（3–7 位數字）</label>
                <input id="love" className="pp-input pp-num" inputMode="numeric" placeholder="例：919" maxLength={7} value={loveCode}
                  onChange={(e) => setLoveCode(e.target.value.replace(/\D/g, ""))} /></div>
            )}
            {tab === "email" && (
              <div><label className="pp-label" htmlFor="email2">Email（發票與中獎通知寄到這裡）</label>
                <input id="email2" type="email" className="pp-input" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            )}
            <label className="pp-check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>下次自動帶入（只存在這支手機）</span>
            </label>
          </section>

          {error && <p role="alert" className="pp-err">{error}</p>}
          <button type="button" className="pp-btn" onClick={pay} disabled={busy}>
            {busy ? "處理中…" : <>付款 <span className="pp-num">{quote.amount}</span> 元</>}
          </button>
          {info && <div className="pp-note" role="status">{info}</div>}
          {stuckOrder && (
            <div className="pp-note" role="alert" style={{ display: "grid", gap: 10 }}>
              <b>剛才的街口／LINE Pay 付款還沒完成</b>
              <span style={{ fontSize: 14 }}>{SWITCH_HINT}</span>
              <button type="button" className="pp-btn" onClick={() => void switchMethod(stuckOrder)} disabled={busy}>{busy ? "處理中…" : "放棄剛才的付款，改用其他方式"}</button>
              <a className="pp-btn pp-btn--ghost" href={`/pay/result?order=${encodeURIComponent(stuckOrder)}`}>查看剛才的付款結果</a>
            </div>
          )}
          {methodNames.length > 0 && <p className="pp-fine" style={{ textAlign: "center" }}>可使用 {methodNames.join("、")}</p>}
          <div className="pp-note">付款後請在 <b>{siteRate(quote.siteName).graceMinutes} 分鐘內</b>離場，柵欄會自動開啟</div>
          {providerNotice ? <p className="pp-fine">🔒 {providerNotice}</p> : <p className="pp-fine">付款由{providerLabel}處理。</p>}
        </>
      )}

      {step === "card" && quote && tappay && (
        <TappayCard setup={tappay} orderNo={orderNo} amount={quote.amount} notice={providerNotice}
          onCancel={() => { setTappay(null); setStep("confirm"); void fetchQuote(quote.plate); }}
          onSwitch={() => void afterSwitch()} />
      )}

      {step === "redirect" && quote && (
        <section className="pp-card" style={{ textAlign: "center" }} aria-live="polite">
          <h2 className="pp-h" style={{ marginBottom: 4 }}>正在前往付款…</h2>
          <p className="pp-fine pp-num">訂單 {orderNo}</p>
          {quote.mock && <>
            <p className="pp-sub" style={{ margin: "12px 0" }}>本機模擬環境不會真的付款，請按下方按鈕假裝付款成功。</p>
            <button type="button" className="pp-btn" onClick={() => setStep("done")}>模擬付款成功</button>
          </>}
        </section>
      )}
    </>
  );
}

/** 認車照片（入場時拍的車牌＋車頭）；沒有照片或載入失敗時顯示文字 */
function CarPhoto({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <span className="pp-photo">沒有照片</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="pp-photo" src={src} alt="入場時拍的照片" onError={() => setFailed(true)} />;
}

/** 全形英數、符號轉半形（手機輸入法常打出全形「／」） */
function toHalfWidth(s: string) {
  return s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, " ");
}

/** 手機條碼輸入框下方的即時提示 */
function BarcodeHint({ id, value, state }: { id: string; value: string; state: "idle" | "checking" | "ok" | "not_found" | "unknown" }) {
  const bad = { fontSize: 14, color: "var(--pp-red, #B42318)", margin: "6px 2px 0" } as const;
  const note = { fontSize: 14, color: "var(--pp-grey)", margin: "6px 2px 0" } as const;
  if (!value) return <p id={id} style={note}>格式：「/」加 7 碼，例如 /ABC+123</p>;
  if (!value.startsWith("/")) return <p id={id} role="alert" style={bad}>手機條碼要以「/」開頭。</p>;
  if (value.length < 8) return <p id={id} style={note}>還差 {8 - value.length} 碼</p>;
  if (!isMobileBarcode(value)) return <p id={id} role="alert" style={bad}>格式不正確：「/」後面只能是數字、大寫英文或 + - .</p>;
  if (state === "checking") return <p id={id} role="status" style={note}>確認條碼中…</p>;
  if (state === "ok") return <p id={id} role="status" style={{ ...note, color: "var(--pp-teal, #0F766E)" }}>✓ 手機條碼正確</p>;
  if (state === "not_found") return <p id={id} role="alert" style={bad}>查無此手機條碼，請確認輸入是否正確。</p>;
  return <p id={id} style={note}>格式正確</p>;
}

/** 手機條碼明顯有錯（輸入框變紅） */
function barcodeBad(v: string, state: string) {
  if (!v) return false;
  if (!v.startsWith("/")) return true;
  if (v.length === 8 && !isMobileBarcode(v)) return true;
  return state === "not_found";
}

/** 付款按不下去時，把畫面捲到手機條碼欄位並游標放進去，車主一眼看到哪裡要改 */
function focusBarcode() {
  const el = document.getElementById("barcode");
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  (el as HTMLInputElement).focus({ preventScroll: true });
}
