"use client";

// TapPay 付款：Apple Pay／Google Pay（手機錢包，按一下用指紋或臉部確認）、LINE Pay／街口（跳到 App 付款再回來）＋信用卡欄位（TapPay Fields）。
// 卡號都在 TapPay／Apple／Google 的畫面裡輸入，我們的網頁拿不到卡號。
// 取得 prime（90 秒內有效、只能用一次）後送到 /api/pay/tappay/charge 扣款。
// 錢包按鈕只在「有開通」且「這支手機支援」時出現（iPhone Safari 才有 Apple Pay；Android Chrome 才有 Google Pay）。
import { useEffect, useRef, useState } from "react";
import { ABANDON_MESSAGE, SWITCH_HINT, abandonPayment } from "./abandon";

interface TPDirectLike {
  setupSDK(appId: number, appKey: string, serverType: string): void;
  card: {
    setup(cfg: unknown): void;
    onUpdate(cb: (u: { canGetPrime: boolean; hasError: boolean; cardType: string; status: { number: number; expiry: number; ccv: number } }) => void): void;
    getPrime(cb: (r: { status: number; msg?: string; card?: { prime?: string } }) => void): void;
  };
  paymentRequestApi?: {
    checkAvailability(): boolean;
    setupApplePay(cfg: { merchantIdentifier: string; countryCode: string }): void;
    setupPaymentRequest(data: unknown, cb: (r: { browserSupportPaymentRequest: boolean; canMakePaymentWithActiveCard: boolean }) => void): void;
    getPrime(cb: (r: { status: number; msg?: string; prime?: string }) => void): void;
  };
  googlePay?: {
    setupGooglePay(cfg: unknown): void;
    setupPaymentRequest(req: unknown, cb: (err: unknown, r: { canUseGooglePay?: boolean } | null) => void): void;
    setupGooglePayButton(cfg: { el: string | HTMLElement; color: string; type: string; getPrimeCallback: (err: unknown, prime: string) => void }): void;
  };
  /** 電子支付：取得 prime → 伺服器回 payment_url → redirect 到 App／付款頁 */
  linePay?: { getPrime(cb: (a: unknown, b?: unknown) => void): void };
  jkoPay?: { getPrime(cb: (a: unknown, b?: unknown) => void): void };
  redirect?(url: string): void;
}
declare global { interface Window { TPDirect?: TPDirectLike; ApplePaySession?: unknown } }

export interface TappaySetup {
  appId: number; appKey: string; serverType: "sandbox" | "production"; sdkUrl: string;
  applePay?: { merchantIdentifier: string }; googlePay?: { googleMerchantId: string | null }; merchantName?: string;
  linePay?: true; jkoPay?: true;
}
type Method = "card" | "applepay" | "googlepay" | "linepay" | "jkopay";
const GOOGLE_PAY_JS = "https://pay.google.com/gp/p/js/pay.js";

function loadScript(src: string): Promise<void> {
  if (document.querySelector(`script[src="${src}"]`)?.getAttribute("data-loaded")) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.async = true;
    s.onload = () => { s.setAttribute("data-loaded", "1"); resolve(); };
    s.onerror = () => reject(new Error("sdk"));
    document.head.appendChild(s);
  });
}

async function loadSdk(src: string, withGooglePay: boolean): Promise<TPDirectLike> {
  // Google Pay 要先載入 Google 的 pay.js，TapPay SDK 才找得到；載入失敗不影響信用卡
  if (withGooglePay) await loadScript(GOOGLE_PAY_JS).catch(() => {});
  if (!window.TPDirect) await loadScript(src);
  if (!window.TPDirect) throw new Error("sdk");
  return window.TPDirect;
}

const FIELD_STATUS: Record<number, string> = { 2: "格式不正確" };

export function TappayCard({ setup, orderNo, amount, notice, onCancel, onSwitch }: {
  setup: TappaySetup; orderNo: string; amount: number; notice?: string; onCancel: () => void; onSwitch?: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [canPay, setCanPay] = useState(false);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** 這筆訂單已判定失敗（卡片被拒）：要回上一步重新建立付款，不能用同一筆再刷 */
  const [declined, setDeclined] = useState(false);
  const [stuck, setStuck] = useState(false);
  /** 版本 3（12/28 業主）：先平均列出付款方式，點「信用卡」才展開卡號欄位 */
  const [cardOpen, setCardOpen] = useState(false);
  const switchMethod = async () => {
    setBusy(true); setError("");
    const r = await abandonPayment(orderNo);
    if (r === "released") { onSwitch?.(); return; }
    if (r === "paid") { window.location.assign(`/pay/result?order=${encodeURIComponent(orderNo)}`); return; }
    setBusy(false); setError(ABANDON_MESSAGE[r]);
  };
  const tp = useRef<TPDirectLike | null>(null);
  const [apple, setApple] = useState<"none" | "buy" | "set-up">("none");
  const [google, setGoogle] = useState(false);
  const googleEl = useRef<HTMLDivElement | null>(null);
  const charge = useRef<(prime: string, method: Method) => void>(() => {});

  useEffect(() => {
    let alive = true;
    loadSdk(setup.sdkUrl, !!setup.googlePay).then((TPDirect) => {
      if (!alive) return;
      TPDirect.setupSDK(setup.appId, setup.appKey, setup.serverType);
      const price = String(amount);
      const label = setup.merchantName ?? "停車費";
      // Apple Pay：只有 Apple 裝置的瀏覽器有 ApplePaySession
      try {
        const pr = TPDirect.paymentRequestApi;
        if (setup.applePay && pr && window.ApplePaySession && pr.checkAvailability()) {
          pr.setupApplePay({ merchantIdentifier: setup.applePay.merchantIdentifier, countryCode: "TW" });
          pr.setupPaymentRequest({
            supportedNetworks: ["MASTERCARD", "VISA", "JCB"],
            supportedMethods: ["apple_pay"],
            displayItems: [{ label: `停車費 ${orderNo}`, amount: { currency: "TWD", value: price } }],
            total: { label, amount: { currency: "TWD", value: price } },
            options: { requestPayerEmail: false, requestPayerName: false, requestPayerPhone: false, requestShipping: false },
          }, (r) => {
            // 沒綁卡也顯示（Apple 會引導車主綁卡）
            if (alive && r.browserSupportPaymentRequest) setApple(r.canMakePaymentWithActiveCard ? "buy" : "set-up");
          });
        }
      } catch (e) { console.warn("[apple pay]", e); }
      // Google Pay：Android Chrome 等支援的瀏覽器
      try {
        const gp = TPDirect.googlePay;
        if (setup.googlePay && gp) {
          gp.setupGooglePay({
            ...(setup.googlePay.googleMerchantId ? { googleMerchantId: setup.googlePay.googleMerchantId } : {}),
            allowedCardAuthMethods: ["PAN_ONLY", "CRYPTOGRAM_3DS"],
            merchantName: label,
            allowedCountryCodes: ["TW"],
            allowPrepaidCards: true,
          });
          gp.setupPaymentRequest({ allowedNetworks: ["JCB", "MASTERCARD", "VISA"], price, currency: "TWD" }, (err, r) => {
            if (!alive || err || !r?.canUseGooglePay || !googleEl.current) return;
            gp.setupGooglePayButton({
              el: googleEl.current, color: "black", type: "long",
              getPrimeCallback: (e2, prime) => {
                if (e2 || !prime) { setError("Google Pay 沒有完成，可以再試一次或改用信用卡。"); return; }
                charge.current(prime, "googlepay");
              },
            });
            setGoogle(true);
          });
        }
      } catch (e) { console.warn("[google pay]", e); }
      TPDirect.card.setup({
        fields: {
          number: { element: "#tp-number", placeholder: "**** **** **** ****" },
          expirationDate: { element: "#tp-expiry", placeholder: "MM / YY" },
          ccv: { element: "#tp-ccv", placeholder: "背面後三碼" },
        },
        styles: {
          input: { color: "#16252E", "font-size": "17px" },
          ".valid": { color: "#1E7A4F" },
          ".invalid": { color: "#B42318" },
        },
        isMaskCreditCardNumber: true,
        maskCreditCardNumberRange: { beginIndex: 6, endIndex: 11 },
      });
      TPDirect.card.onUpdate((u) => {
        setCanPay(u.canGetPrime);
        const bad = [u.status.number === 2 && "卡號", u.status.expiry === 2 && "有效期限", u.status.ccv === 2 && "安全碼"].filter(Boolean);
        setHint(bad.length ? `${bad.join("、")}${FIELD_STATUS[2]}` : "");
      });
      tp.current = TPDirect;
      setReady(true);
    }).catch(() => alive && setError("刷卡欄位載入失敗，請重新整理頁面，或按出口對講機。"));
    return () => { alive = false; };
  }, [setup, amount, orderNo]);

  /** 拿到 prime 後送出扣款（信用卡、Apple Pay、Google Pay 共用） */
  charge.current = async (prime: string, method: Method) => {
      setBusy(true); setError("");
      const res = await fetch("/api/pay/tappay/charge", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderNo, prime, method }),
      }).catch(() => null);
      const body = await res?.json().catch(() => ({}));
      if (res?.ok && body?.next === "redirect" && typeof body.url === "string") {
        // LINE Pay／街口用 TapPay 的 redirect（手機會直接開 App）；3D 驗證一般跳轉
        if ((method === "linepay" || method === "jkopay") && tp.current?.redirect) tp.current.redirect(body.url);
        else window.location.assign(body.url);
        return;
      }
      if (res?.ok) { window.location.assign(`/pay/result?order=${encodeURIComponent(orderNo)}`); return; }
      setBusy(false);
      // 剛才按了街口／LINE Pay 沒付完又回來改用其他方式：讓車主自己選「放棄剛才的付款」（12/25）
      if (body?.error === "payment_in_progress" && onSwitch) { setStuck(true); return; }
      if (body?.error === "payment_in_progress" || res?.status === 500 || !res) {
        window.location.assign(`/pay/result?order=${encodeURIComponent(orderNo)}`); return;   // 不確定有沒有扣款：到結果頁確認
      }
      setError(body?.message ?? "付款失敗，請改用其他卡片或稍後再試。");
      if (body?.error === "card_declined" || body?.error === "order_expired") setDeclined(true);
  };

  const pay = () => {
    if (!tp.current || !canPay || busy) return;
    setBusy(true); setError("");
    tp.current.card.getPrime((r) => {
      const prime = r.status === 0 ? r.card?.prime : undefined;
      if (!prime) { setBusy(false); setError("卡片資料無法送出，請確認後再試。"); return; }
      charge.current(prime, "card");
    });
  };

  const payApple = () => {
    const pr = tp.current?.paymentRequestApi;
    if (!pr || busy) return;
    setError("");
    pr.getPrime((r) => {
      if (r.status !== 0 || !r.prime) {
        // 車主自己按取消不算錯誤
        if (r.status !== 0 && !/cancel/i.test(r.msg ?? "")) setError("Apple Pay 沒有完成，可以再試一次或改用信用卡。");
        return;
      }
      charge.current(r.prime, "applepay");
    });
  };

  /** LINE Pay／街口：向 TapPay 取 prime 後送出，伺服器會回跳轉網址 */
  const payApp = (method: "linepay" | "jkopay") => {
    const api = method === "linepay" ? tp.current?.linePay : tp.current?.jkoPay;
    if (!api || busy) return;
    setBusy(true); setError("");
    // TapPay Web SDK 的 LINE Pay／街口 getPrime 只回一個結果物件 { status, msg, prime }（12/20 正式站實測），
    // 不是 (err, result)；兩種寫法都接受：取有 status 的那個當結果
    api.getPrime((a, b) => {
      const r = ((b ?? a) ?? {}) as { status?: number; msg?: string; message?: string; prime?: string };
      if (r.status !== 0 || !r.prime) {
        const code = [r.status, r.msg ?? r.message].filter((x) => x !== undefined && x !== "").join("：");
        console.error("[tappay getPrime]", method, a, b);
        setBusy(false);
        setError(`${method === "linepay" ? "LINE Pay" : "街口支付"}暫時無法使用，請改用其他付款方式。${code ? `（${code}）` : ""}`);
        return;
      }
      charge.current(r.prime, method);
    });
  };
  const appPay = !!(ready && ((setup.linePay && tp.current?.linePay) || (setup.jkoPay && tp.current?.jkoPay)));

  const box = { border: "2px solid #D5DCDF", borderRadius: 12, padding: "13px 14px", height: 52, background: "#F8FAFA", boxSizing: "border-box" } as const;
  const showWallets = ready && !declined && (apple !== "none" || google || appPay);
  // 沒有其他付款方式可選（或卡片被拒要重來）時，直接顯示卡號欄位；載入中先都不顯示，避免卡號欄位閃一下
  const cardShown = cardOpen || declined || (ready && !showWallets);
  // 卡號欄位是 TapPay 的 iframe，一開始就要畫好；收起時只是摺疊，不拿掉
  const collapsed = { height: 0, overflow: "hidden", visibility: "hidden" } as const;
  return (
    <>
      <section className="pp-card" aria-label="付款金額" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <strong style={{ fontSize: 17 }}>付款金額</strong>
        <span><b className="pp-num" style={{ fontSize: 36, color: "var(--pp-teal)" }}>{amount}</b> 元</span>
      </section>

      <section className="pp-card" aria-label="付款方式" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {cardShown && showWallets ? (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <h2 className="pp-h" style={{ margin: 0 }}>輸入信用卡</h2>
            <button type="button" className="pp-btn pp-btn--ghost" style={{ width: "auto", minHeight: 44, padding: "0 14px", fontSize: 15 }}
              onClick={() => { setCardOpen(false); setError(""); }} disabled={busy}>換其他方式</button>
          </div>
        ) : (
          <h2 className="pp-h" style={{ margin: 0 }}>{showWallets || !ready ? "選擇付款方式" : "輸入信用卡"}</h2>
        )}
        {!ready && !error && <p className="pp-fine" role="status">付款方式載入中…</p>}
        {/* 錢包區塊一直留在畫面上（Google Pay 按鈕要畫進固定的容器），沒有可用的錢包或已選信用卡時隱藏 */}
        <div style={{ display: showWallets && !cardShown ? "flex" : "none", flexDirection: "column", gap: 10 }}>
          {apple !== "none" && (
            // 跟街口、LINE Pay 同一款整列樣式（12/28 業主）；左邊的標誌是 Safari 內建的 Apple Pay 標誌圖（-webkit-named-image），跟街口方塊同尺寸
            <button type="button" className="pp-pay-row" onClick={payApple} disabled={busy} aria-label="使用 Apple Pay 付款">
              <span aria-hidden className="pp-pay-badge pp-pay-badge--apple" />
              <span style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
                <b style={{ fontSize: 17 }}>Apple Pay</b>
                <span style={{ fontSize: 13, color: "var(--pp-grey)" }}>{apple === "set-up" ? "先在錢包加入卡片，再完成付款" : "用 Face ID 或 Touch ID 快速付款"}</span>
              </span>
              <span aria-hidden style={{ fontSize: 24, color: "#9AABB3" }}>›</span>
            </button>
          )}
          <div ref={googleEl} style={{ display: google ? "block" : "none", minHeight: 48, pointerEvents: busy ? "none" : undefined }} aria-label="使用 Google Pay 付款" />
          {ready && setup.linePay && tp.current?.linePay && (
            <AppPayRow color="#06C755" badge="LINE" name="LINE Pay" sub="開啟 LINE 完成付款" disabled={busy} onClick={() => payApp("linepay")} />
          )}
          {ready && setup.jkoPay && tp.current?.jkoPay && (
            <AppPayRow color="#E50012" badge="街口" name="街口支付" sub="開啟街口 App 完成付款" disabled={busy} onClick={() => payApp("jkopay")} />
          )}
          <AppPayRow color="#16323A" badge="CARD" name="信用卡" sub="Visa・Mastercard・JCB" disabled={busy} onClick={() => { setCardOpen(true); setError(""); }} />
        </div>
        <div style={cardShown ? { display: "grid", gap: 12 } : collapsed} aria-hidden={!cardShown}>
        <div>
          <label className="pp-label" htmlFor="tp-number">卡號</label>
          <div id="tp-number" style={box} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div><span className="pp-label">有效期限</span><div id="tp-expiry" style={box} /></div>
          <div><span className="pp-label">安全碼</span><div id="tp-ccv" style={box} /></div>
        </div>
        </div>
        {hint && <p role="status" className="pp-err" style={{ fontSize: 14 }}>{hint}</p>}
        {error && <p role="alert" className="pp-err" style={{ fontSize: 14 }}>{error}</p>}
        {stuck && (
          <div className="pp-note" role="alert" style={{ display: "grid", gap: 10 }}>
            <b>剛才的街口／LINE Pay 付款還沒完成</b>
            <span style={{ fontSize: 14 }}>{SWITCH_HINT}</span>
            <button type="button" className="pp-btn" onClick={switchMethod} disabled={busy}>{busy ? "處理中…" : "放棄剛才的付款，改用其他方式"}</button>
            <a className="pp-btn pp-btn--ghost" href={`/pay/result?order=${encodeURIComponent(orderNo)}`}>查看剛才的付款結果</a>
          </div>
        )}
        {declined ? (
          <button type="button" className="pp-btn" onClick={onCancel}>重新付款（可改用其他卡片）</button>
        ) : cardShown && (
          <button type="button" className="pp-btn" onClick={pay} disabled={!ready || !canPay || busy}>
            {busy ? "付款處理中，請勿關閉頁面…" : !ready ? "載入中…" : <>信用卡付款 <span className="pp-num">{amount}</span> 元</>}
          </button>
        )}
      </section>

      {!declined && <button type="button" className="pp-btn pp-btn--ghost" onClick={onCancel} disabled={busy}>返回修改</button>}
      {notice && <p className="pp-fine">🔒 {notice}</p>}
      <p className="pp-fine pp-num" style={{ textAlign: "center" }}>訂單 {orderNo}</p>
    </>
  );
}

/** LINE Pay／街口：一整列可點的付款方式（品牌色字樣，不使用官方商標圖） */
function AppPayRow({ color, badge, name, sub, disabled, onClick }: {
  color: string; badge: string; name: string; sub: string; disabled: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className="pp-pay-row" onClick={onClick} disabled={disabled} aria-label={`使用${name}付款`}>
      <span className="pp-pay-badge" style={{ background: color }}>{badge}</span>
      <span style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
        <b style={{ fontSize: 17 }}>{name}</b>
        <span style={{ fontSize: 13, color: "var(--pp-grey)" }}>{sub}</span>
      </span>
      <span aria-hidden style={{ fontSize: 24, color: "#9AABB3" }}>›</span>
    </button>
  );
}
