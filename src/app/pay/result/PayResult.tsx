"use client";

import { useEffect, useState } from "react";
import { PayShell, ResultView, fmtTime as fmt } from "../ui";
import { ABANDON_MESSAGE, SWITCH_HINT, abandonPayment } from "../abandon";

interface Order {
  orderNo: string; status: string; amount: number; plate: string; siteCode: string; siteName: string; paidAt: string | null; exitUntil: string | null; method: string | null;
  failReason?: string | null; recentFailures?: number; plateNo?: string;
}

export function PayResult({ orderNo }: { orderNo: string }) {
  const [o, setO] = useState<Order | null>(null);
  const [missing, setMissing] = useState(false);
  const [waited, setWaited] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [switchErr, setSwitchErr] = useState("");
  /** 街口／LINE Pay 沒付完：放棄這筆，回繳費頁改用其他方式（12/25） */
  const switchMethod = async () => {
    if (!o) return;
    setSwitching(true); setSwitchErr("");
    const r = await abandonPayment(o.orderNo);
    if (r === "released") { window.location.assign(`/pay${o.plateNo ? `?plate=${encodeURIComponent(o.plateNo)}` : ""}`); return; }
    setSwitching(false);
    if (r === "paid") { window.location.reload(); return; }
    setSwitchErr(ABANDON_MESSAGE[r]);
  };

  useEffect(() => {
    if (!orderNo) { setMissing(true); return; }
    let stop = false;
    let n = 0;
    const tick = async () => {
      n++;
      // 前 10 秒只讀資料庫（等 NotifyURL）；之後每 5 秒順便向統一金流查一次
      const refresh = n > 5 && n % 3 === 0;
      const r = await fetch(`/api/pay/orders/${encodeURIComponent(orderNo)}${refresh ? "?refresh=1" : ""}`, { cache: "no-store" }).catch(() => null);
      if (stop) return;
      if (r?.status === 404) { setMissing(true); return; }
      const b = r?.ok ? ((await r.json()) as Order) : null;
      if (b) setO(b);
      setWaited(n * 2);
      if (b && ["paid", "failed", "expired", "refunded"].includes(b.status)) return;
      if (n < 60) setTimeout(tick, 2000);
    };
    tick();
    return () => { stop = true; };
  }, [orderNo]);

  const card = (children: React.ReactNode) => (
    <PayShell>
      <section className="pp-card" style={{ display: "grid", gap: 12 }} aria-live="polite">{children}</section>
    </PayShell>
  );

  if (missing) return card(<>
    <h1 className="pp-title">找不到這筆付款</h1>
    <p style={{ margin: 0, color: "var(--pd-muted)" }}>請回到繳費頁重新查詢車牌；如果已經扣款，請按出口對講機，我們會協助處理。</p>
  </>);
  if (!o || ["pending", "unknown", "created"].includes(o.status)) return card(<>
    <div className="pd-chip pd-chip--info">確認中</div>
    <h1 className="pp-title">正在確認付款結果…</h1>
    <p style={{ margin: 0, color: "var(--pd-muted)", lineHeight: 1.8 }}>
      通常幾秒內完成，請不要重複付款。{waited >= 60 && "確認時間比較久，若已扣款請按出口對講機，我們會協助開閘。"}
    </p>
    {o && <p className="pd-label pd-mono" style={{ margin: 0 }}>{o.plate}・NT${o.amount}・訂單 {o.orderNo}</p>}
    {o && waited >= 6 && <>
      <p className="pp-fine" style={{ margin: 0 }}>還沒在街口／LINE Pay 付款，想改用信用卡？{SWITCH_HINT}</p>
      <button type="button" className="pp-btn pp-btn--ghost" onClick={switchMethod} disabled={switching}>{switching ? "處理中…" : "改用其他付款方式"}</button>
      {switchErr && <p role="alert" className="pp-err" style={{ margin: 0 }}>{switchErr}</p>}
    </>}
  </>);
  if (o.status === "paid") return (
    <PayShell>
      <ResultView tone="done" title="繳費完成" plate={o.plate} timeLabel="請在這個時間前離場" time={o.exitUntil ? fmt(o.exitUntil) : undefined}
        timeNote="柵欄會自動開啟，一路順風"
        rows={[["已付金額", `${o.amount} 元`], ...(o.method ? [["付款方式", o.method] as [string, string]] : []),
          ...(o.paidAt ? [["付款時間", fmt(o.paidAt)] as [string, string]] : []), ["停車場", o.siteName]]}
        onDone={() => window.location.assign("/pay")} />
      <p className="pp-fine" style={{ textAlign: "center" }}>電子發票會在付款後開立，寄到您選的載具或 Email</p>
    </PayShell>
  );
  // 付款失敗：說明原因、可以換卡或改用 Apple Pay／Google Pay；連續失敗就請車主按對講機
  const retry = `/pay${o.plateNo ? `?plate=${encodeURIComponent(o.plateNo)}` : ""}`;
  const many = (o.recentFailures ?? 0) >= 3;
  return card(<>
    <div className="pd-chip pd-chip--warn">付款未完成</div>
    <h1 className="pp-title">這筆付款沒有成功</h1>
    <p style={{ margin: 0, color: "var(--pd-muted)", lineHeight: 1.8 }}>
      沒有扣款。{o.status === "expired" ? "付款頁停留太久，訂單已逾時。" : o.failReason ? `原因：${o.failReason}。` : ""}
    </p>
    <div className="pd-card" style={{ padding: "12px 16px", display: "grid", gap: 6 }}>
      <strong>可以這樣重新付款</strong>
      <span>・換一張信用卡</span>
      <span>・改用其他付款方式（行動支付、電子錢包）</span>
      <span className="pd-label">付款頁會列出這個停車場可以用的所有方式，再選一次就好。</span>
    </div>
    <a className="pp-btn" href={retry}>換卡或改用其他方式付款</a>
    <p style={{ margin: 0, color: many ? "var(--pd-danger)" : "var(--pd-muted)", lineHeight: 1.8 }}>
      {many ? "已經失敗好幾次了，請直接按出口的對講機，我們會協助你出場。" : "一直付不成功，請按出口的對講機，我們會協助你出場。"}
    </p>
    <p className="pd-label pd-mono" style={{ margin: 0 }}>{o.plate}・NT${o.amount}・訂單 {o.orderNo}</p>
  </>);
}
