"use client";

// TapPay 刷卡欄位（TapPay Fields）：卡號、有效期限、安全碼都在 TapPay 的 iframe 裡輸入，我們的網頁拿不到卡號。
// 取得 prime（90 秒內有效、只能用一次）後送到 /api/pay/tappay/charge 扣款。
import { useEffect, useRef, useState } from "react";

interface TPDirectLike {
  setupSDK(appId: number, appKey: string, serverType: string): void;
  card: {
    setup(cfg: unknown): void;
    onUpdate(cb: (u: { canGetPrime: boolean; hasError: boolean; cardType: string; status: { number: number; expiry: number; ccv: number } }) => void): void;
    getPrime(cb: (r: { status: number; msg?: string; card?: { prime?: string } }) => void): void;
  };
}
declare global { interface Window { TPDirect?: TPDirectLike } }

export interface TappaySetup { appId: number; appKey: string; serverType: "sandbox" | "production"; sdkUrl: string }

function loadSdk(src: string): Promise<TPDirectLike> {
  if (window.TPDirect) return Promise.resolve(window.TPDirect);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.async = true;
    s.onload = () => (window.TPDirect ? resolve(window.TPDirect) : reject(new Error("sdk")));
    s.onerror = () => reject(new Error("sdk"));
    document.head.appendChild(s);
  });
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

  useEffect(() => {
    let alive = true;
    loadSdk(setup.sdkUrl).then((TPDirect) => {
      if (!alive) return;
      TPDirect.setupSDK(setup.appId, setup.appKey, setup.serverType);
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
  }, [setup]);

  const pay = () => {
    if (!tp.current || !canPay || busy) return;
    setBusy(true); setError("");
    tp.current.card.getPrime(async (r) => {
      const prime = r.status === 0 ? r.card?.prime : undefined;
      if (!prime) { setBusy(false); setError("卡片資料無法送出，請確認後再試。"); return; }
      const res = await fetch("/api/pay/tappay/charge", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderNo, prime }),
      }).catch(() => null);
      const body = await res?.json().catch(() => ({}));
      if (res?.ok && body?.next === "redirect" && typeof body.url === "string") { window.location.assign(body.url); return; }
      if (res?.ok) { window.location.assign(`/pay/result?order=${encodeURIComponent(orderNo)}`); return; }
      setBusy(false);
      if (body?.error === "payment_in_progress" || res?.status === 500 || !res) {
        window.location.assign(`/pay/result?order=${encodeURIComponent(orderNo)}`); return;   // 不確定有沒有扣款：到結果頁確認
      }
      setError(body?.message ?? "付款失敗，請改用其他卡片或稍後再試。");
      if (body?.error === "card_declined" || body?.error === "order_expired") setDeclined(true);
    });
  };

  const box = { border: "1px solid var(--pd-line, #D9DEE2)", borderRadius: 12, padding: "12px 14px", height: 48, background: "#fff" } as const;
  return (
    <section className="pd-card" style={{ display: "flex", flexDirection: "column", gap: 14, padding: "22px 20px" }} aria-label="信用卡付款">
      <h2 className="pd-serif" style={{ margin: 0, fontSize: 20 }}>信用卡付款 NT$<span className="pd-mono">{amount}</span></h2>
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
