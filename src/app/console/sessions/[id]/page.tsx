import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getSiteRecords } from "@/lib/data";
import { dbConfigured } from "@/lib/db";
import { formatDateTime, formatMoney } from "@/lib/format";
import { getSessionDetail, type PhotoKind, type PhotoSide } from "@/lib/sessionPhotos";

export const metadata: Metadata = { title: "進出紀錄照片" };

const KIND_LABEL: Record<PhotoKind, string> = { full: "整張照片", plate: "車牌特寫", front: "車頭（繳費頁認車用）" };
const SIDE_LABEL: Record<PhotoSide, string> = { entry: "入場", exit: "出場" };
const STATUS_LABEL: Record<string, string> = { open: "在場", paid: "在場（已付款）", exiting: "出場中", exception: "待確認", closed: "已出場", voided: "已作廢" };

// 一筆停車紀錄的入場／出場照片（整張照、車牌特寫、車頭）。照片保存 90 天。
export default async function SessionPhotosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!dbConfigured()) notFound();
  const codes = (await getSiteRecords(await getCurrentUser())).map((s) => s.code);
  const d = await getSessionDetail(codes, id);
  if (!d) notFound();
  const sides: PhotoSide[] = ["entry", "exit"];
  return (
    <main className="pd-main">
      <header className="pd-page-head">
        <div>
          <nav aria-label="路徑" className="pd-label">
            <Link href="/console">營運總覽</Link> ／ <Link href="/console/sessions">車輛進出紀錄</Link> ／ 照片
          </nav>
          <h1 className="pd-page-title"><span className="pd-plate">{d.plate}</span></h1>
          <p className="pd-label">
            {d.siteName}・入場 {formatDateTime(d.entryAt)}・出場 {d.exitAt ? formatDateTime(d.exitAt) : "—"}・已收 {formatMoney(d.charged)}・{STATUS_LABEL[d.status] ?? d.status}
          </p>
        </div>
      </header>

      {sides.map((side) => {
        const list = d.photos.filter((p) => p.side === side);
        return (
          <section key={side} aria-label={`${SIDE_LABEL[side]}照片`} className="pd-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>{SIDE_LABEL[side]}照片</h2>
            {list.length === 0 ? (
              <p className="pd-label" style={{ margin: 0 }}>
                {side === "exit" && !d.exitAt ? "車輛還沒出場。" : side === "exit" ? "沒有照片（出口相機沒讀到這台車、照片還在上傳，或已超過 90 天保存期限）。"
                  : "沒有照片（後台補登、相機沒傳照片，或已超過 90 天保存期限）。"}
              </p>
            ) : (
              <div className="pd-grid pd-grid-3" style={{ gap: 14 }}>
                {list.map((p) => {
                  const src = `/api/sessions/photo?s=${d.id}&side=${side}&kind=${p.kind}`;
                  return (
                    <figure key={p.kind} style={{ margin: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                      <a href={src} target="_blank" rel="noopener" className="pd-camera" style={{ background: "#26343D" }} aria-label={`開啟${SIDE_LABEL[side]}${KIND_LABEL[p.kind]}原圖`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`${d.plate} ${SIDE_LABEL[side]}${KIND_LABEL[p.kind]}`} loading="lazy" style={{ objectFit: "contain" }} />
                      </a>
                      <figcaption className="pd-label">{KIND_LABEL[p.kind]}・點圖看原尺寸</figcaption>
                    </figure>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      <p className="pd-label">照片含車牌，屬個人資料：只在後台查看，保存 90 天後自動刪除，請勿外流。</p>
    </main>
  );
}
