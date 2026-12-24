"use client";

// 車主繳費頁共用外框與畫面（12/18 改版，依設計稿「車格多多繳費頁設計稿」）。
import { COMPANY } from "@/lib/siteContent";

const phoneText = COMPANY.phone ? COMPANY.phone.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1-$2-$3") : null;

export const fmtTime = (d: Date | string) =>
  new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(d));
export const fmtDateTime = (d: Date | string) => {
  const p = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    .formatToParts(new Date(d));
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("month")}/${v("day")} ${v("hour")}:${v("minute")}`;
};
export const fmtDuration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} 小時 ${min % 60} 分` : `${min} 分鐘`);

/** 深色頁首（品牌）＋內容＋客服電話 */
export function PayShell({ logoUrl, banner, onBack, step, hero, children }: {
  logoUrl?: string | null; banner?: string | null; onBack?: () => void; step?: string;
  /** 首頁大標（品牌色塊上的標題與說明） */
  hero?: { title: string; sub?: string };
  children: React.ReactNode;
}) {
  return (
    <div className="pp">
      {banner && <div className="pd-mock-banner" role="note">{banner}</div>}
      <header className={hero ? "pp-head pp-head--hero" : "pp-head"}>
        {onBack && <button type="button" className="pp-back" onClick={onBack} aria-label="上一步">‹</button>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <span className="pp-mark" aria-hidden>{logoUrl ? <img src={logoUrl} alt="" /> : "P"}</span>
        <span className="pp-brand"><b>車格多多</b><small>PARKDODO</small></span>
        {step && <span className="pp-step">{step}</span>}
        {hero && <div className="pp-hero-band"><h1>{hero.title}</h1>{hero.sub && <p>{hero.sub}</p>}</div>}
      </header>
      <main className="pp-main">{children}</main>
      {phoneText && (
        <footer className="pp-foot">
          有問題請撥客服 <a href={`tel:${COMPANY.phone}`} className="pp-num">{phoneText}</a>
        </footer>
      )}
    </div>
  );
}

export function CheckIcon() {
  return <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}
export function ClockIcon({ size = 40 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}

/** 完成／免費／月租畫面：大圖示、標題、車牌、大時間、明細 */
export function ResultView({ tone, title, plate, timeLabel, time, timeNote, rows, onDone }: {
  tone: "done" | "soft"; title: string; plate: string; timeLabel?: string; time?: string; timeNote?: string;
  rows: [string, string][]; onDone: () => void;
}) {
  return (
    <>
      <section className="pp-hero" aria-live="polite">
        <span className={`pp-badge${tone === "soft" ? " pp-badge--soft" : ""}`}>{tone === "done" ? <CheckIcon /> : <ClockIcon />}</span>
        <h1 className="pp-title" style={{ fontSize: 26 }}>{title}</h1>
        <div className="pp-plate">{plate}</div>
      </section>
      {time && (
        <section className="pp-card pp-big">
          <span className="pp-k">{timeLabel}</span>
          <b className="pp-num" style={{ color: tone === "done" ? "var(--pp-navy)" : "var(--pp-teal)" }}>{time}</b>
          {timeNote && <strong style={{ fontSize: 15 }}>{timeNote}</strong>}
        </section>
      )}
      {rows.length > 0 && (
        <dl className="pp-card pp-rows" style={{ margin: 0 }}>
          {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="pp-num">{v}</dd></div>)}
        </dl>
      )}
      <button type="button" className="pp-btn" style={{ marginTop: "auto" }} onClick={onDone}>完成</button>
    </>
  );
}
