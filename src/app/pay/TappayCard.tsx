"use client";

// TapPay 付款：Apple Pay／Google Pay（手機錢包，按一下用指紋或臉部確認）、LINE Pay／街口（跳到 App 付款再回來）＋信用卡欄位（TapPay Fields）。
// 卡號都在 TapPay／Apple／Google 的畫面裡輸入，我們的網頁拿不到卡號。
// 取得 prime（90 秒內有效、只能用一次）後送到 /api/pay/tappay/charge 扣款。
// 錢包按鈕只在「有開通」且「這支手機支援」時出現（iPhone Safari 才有 Apple Pay；Android Chrome 才有 Google Pay）。
import { useEffect, useRef, useState } from "react";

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
  linePay?: { getPrime(cb: (err: unknown, r: { prime?: string; status?: number; msg?: string } | null) => void): void };
  jkoPay?: { getPrime(cb: (err: unknown, r: { prime?: string; status?: number; msg?: string } | null) => void): void };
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

export function TappayCard({ setup, orderNo, amount, notice, onCancel }: {
  setup: TappaySetup; orderNo: string; amount: number; notice?: string; onCancel: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [canPay, setCanPay] = useState(false);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** 這筆訂單已判定失敗（卡片被拒）：要回上一步重新建立付款，不能用同一筆再刷 */
  const [declined, setDeclined] = useState(false);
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
    api.getPrime((err, r) => {
      if (err || !r?.prime) {
        // 把 TapPay 的錯誤代碼顯示出來，方便客服／工程排查（例：-2 網域未登記、APP_KEY 錯誤…）
        const e = (err ?? r ?? {}) as { status?: number; msg?: string; message?: string };
        const code = [e.status, e.msg ?? e.message].filter((x) => x !== undefined && x !== "").join("：");
        console.error("[tappay getPrime]", method, err, r);
        setBusy(false);
        setError(`${method === "linepay" ? "LINE Pay" : "街口支付"}暫時無法使用，請改用其他付款方式。${code ? `（${code}）` : ""}`);
        return;
      }
      charge.current(r.prime, method);
    });
  };
  const appPay = !!(ready && ((setup.linePay && tp.current?.linePay) || (setup.jkoPay && tp.current?.jkoPay)));

  const box = { border: "1px solid var(--pd-line, #D9DEE2)", borderRadius: 12, padding: "12px 14px", height: 48, background: "#fff" } as const;
  return (
    <section className="pd-card" style={{ display: "flex", flexDirection: "column", gap: 14, padding: "22px 20px" }} aria-label="付款">
      <h2 className="pd-serif" style={{ margin: 0, fontSize: 20 }}>付款 NT$<span className="pd-mono">{amount}</span></h2>
      {/* 錢包區塊一直留在畫面上（Google Pay 按鈕要畫進固定的容器），沒有可用的錢包時隱藏 */}
      <div style={{ display: !declined && (apple !== "none" || google || appPay) ? "flex" : "none", flexDirection: "column", gap: 10 }}>
        {apple !== "none" && (
          <button type="button" aria-label="使用 Apple Pay 付款" onClick={payApple} disabled={busy}
            className={`pd-apple-pay pd-apple-pay--${apple}`} />
        )}
        <div ref={googleEl} style={{ display: google ? "block" : "none", minHeight: 48, pointerEvents: busy ? "none" : undefined }} aria-label="使用 Google Pay 付款" />
        {ready && setup.linePay && tp.current?.linePay && (
          <button type="button" onClick={() => payApp("linepay")} disabled={busy} className="pd-app-pay" style={{ background: "#06C755" }}>LINE Pay</button>
        )}
        {ready && setup.jkoPay && tp.current?.jkoPay && (
          <button type="button" onClick={() => payApp("jkopay")} disabled={busy} className="pd-app-pay" style={{ background: "#E50012" }}>街口支付</button>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--pd-muted)", fontSize: 14 }}>
          <span style={{ flex: 1, height: 1, background: "var(--pd-line, #D9DEE2)" }} />或輸入信用卡<span style={{ flex: 1, height: 1, background: "var(--pd-line, #D9DEE2)" }} />
        </div>
      </div>
      <label className="pd-label" htmlFor="tp-number">卡號</label>
      <div id="tp-number" style={box} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div><span className="pd-label">有效期限</span><div id="tp-expiry" style={{ ...box, marginTop: 6 }} /></div>
        <div><span className="pd-label">安全碼</span><div id="tp-ccv" style={{ ...box, marginTop: 6 }} /></div>
      </div>
      {hint && <p role="status" style={{ margin: 0, color: "var(--pd-danger)" }}>{hint}</p>}
      {error && <p role="alert" style={{ margin: 0, color: "var(--pd-danger)" }}>{error}</p>}
      {declined ? (
        <button type="button" className="pd-btn pd-btn--primary pd-btn--block pd-btn--lg" onClick={onCancel}>重新付款（可改用其他卡片）</button>
      ) : (
        <>
          <button type="button" className="pd-btn pd-btn--primary pd-btn--block pd-btn--lg" onClick={pay} disabled={!ready || !canPay || busy}>
            {busy ? "付款處理中，請勿關閉頁面…" : !ready ? "載入中…" : <>確認付款 NT$<span className="pd-mono">{amount}</span></>}
          </button>
          <button type="button" className="pd-btn pd-btn--block" onClick={onCancel} disabled={busy}>返回</button>
        </>
      )}
      {notice && <p className="pd-label" style={{ margin: 0, lineHeight: 1.7 }}>🔒 {notice}</p>}
      <p className="pd-label pd-mono" style={{ margin: 0 }}>訂單 {orderNo}</p>
    </section>
  );
}
