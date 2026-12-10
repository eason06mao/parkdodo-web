"use client";

import { useRouter } from "next/navigation";

/** 營運總覽的場站切換：改網址 ?site=代碼 */
export function SiteSelect({ sites, current }: { sites: { code: string; label: string }[]; current: string }) {
  const router = useRouter();
  return (
    <>
      <label htmlFor="site" className="pd-sr-only">場站</label>
      <select id="site" className="pd-select" style={{ width: "auto", minWidth: 180 }} value={current}
        onChange={(e) => router.push(`/console?site=${encodeURIComponent(e.target.value)}`)}>
        {sites.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
      </select>
    </>
  );
}
