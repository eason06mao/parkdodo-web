"use client";

import { useEffect, useRef, useState } from "react";

// 即時影像（近即時快照）：頁面開著時每 2 秒向雲端要一張最新快照；切到別的分頁或縮小視窗就暫停，不耗網路。
// 工控機收到「有人在看」後約 2–4 秒開始傳；工控機離線或相機不支援時顯示原因。
// onDemand（場內監視器）：預設不傳，按「開始看」才開始，5 分鐘後自動停止，避免忘了關一直傳。
const ON_DEMAND_MS = 5 * 60_000;

export function LiveSnapshot({ laneId, laneName, online, endpoint, onDemand = false }: {
  laneId: string; laneName: string; online: boolean; endpoint?: string; onDemand?: boolean;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [at, setAt] = useState<Date | null>(null);
  const [state, setState] = useState<"waiting" | "live" | "stale" | "error">("waiting");
  const [paused, setPaused] = useState(onDemand);
  const [misses, setMisses] = useState(0);   // 連續沒拿到畫面的次數（每次 2 秒）
  const lastUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!online || paused) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setMisses(0);
    const tick = async () => {
      if (stop) return;
      if (document.visibilityState === "visible") {
        try {
          const r = await fetch(endpoint ?? `/api/lanes/${laneId}/live`, { cache: "no-store" });
          if (r.status === 200) {
            const url = URL.createObjectURL(await r.blob());
            if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
            lastUrl.current = url;
            setSrc(url);
            const t = r.headers.get("x-captured-at");
            setAt(t ? new Date(t) : new Date());
            setState("live");
            setMisses(0);
          } else if (r.status === 204) {
            setState((s) => (s === "live" ? "stale" : s));
            setMisses((m) => m + 1);
          } else {
            setState("error");
          }
        } catch { setState("error"); }
      }
      if (!stop) timer = setTimeout(tick, 2000);
    };
    tick();
    const auto = onDemand ? setTimeout(() => setPaused(true), ON_DEMAND_MS) : undefined;
    return () => { stop = true; if (timer) clearTimeout(timer); if (auto) clearTimeout(auto); };
  }, [laneId, online, paused, endpoint, onDemand]);

  useEffect(() => () => { if (lastUrl.current) URL.revokeObjectURL(lastUrl.current); }, []);

  const waitedLong = misses >= 8;   // 約 15 秒都沒畫面
  const message = !online ? "工控機離線，暫時沒有即時畫面"
    : paused ? (onDemand ? "按「開始看」顯示畫面（5 分鐘後自動停止）" : "已暫停（按「繼續」恢復）")
    : state === "error" ? "讀取失敗，稍後自動重試"
    : state === "stale" ? "畫面暫停更新（工控機可能忙碌或網路不穩）"
    : waitedLong ? "工控機尚未傳回畫面（可能還沒更新到支援即時影像的版本）" : "連線中…";

  return (
    <div className="pd-camera" style={{ background: "#0D151A", position: "relative", overflow: "hidden" }}>
      {src && state !== "error" && online && !paused ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`${laneName} 即時快照`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", opacity: state === "stale" ? 0.5 : 1 }} />
      ) : null}
      {(state !== "live" || !online || paused) && <span style={{ position: "relative" }}>{message}</span>}
      <span className="pd-live-badge" style={{ position: "absolute", left: 10, top: 10 }}>
        {state === "live" && online && !paused ? `LIVE・${at?.toLocaleTimeString("zh-TW", { hour12: false })}` : "快照"}
      </span>
      {online && (
        <button type="button" className="pd-btn" onClick={() => setPaused((p) => !p)}
          style={{ position: "absolute", right: 10, bottom: 10, minHeight: 32, padding: "4px 12px", fontSize: 13 }}>
          {paused ? (onDemand ? "開始看" : "繼續") : (onDemand ? "停止" : "暫停")}
        </button>
      )}
    </div>
  );
}
