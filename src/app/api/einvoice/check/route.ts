import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { AMEGO_TEST, amegoPost, type AmegoCred } from "@/lib/einvoice/amego";
import { siteRecords } from "@/lib/mock/tenancy";
import { can } from "@/lib/permissions";

// GET /api/einvoice/check：檢查光貿 App Key 與「允許 IP」是否設定正確（後台登入後才能用）。
// 做法：用每個金鑰向光貿查詢一筆「不存在的訂單」——只讀取，**不會開立任何發票**。
//   回「查無資料」之類的訊息 → 金鑰、簽章、IP 都通過；回簽章錯誤／IP 不允許 → 設定有問題。
// 金鑰本身不會出現在回應裡。
const SITES: Record<string, string> = { "61082892": "台中沙鹿停車場", "61079159": "台中南屯停車場" };

export async function GET() {
  const user = await getCurrentUser();
  const hq = siteRecords.find((s) => s.operationType === "hq_owned");
  if (!user || !hq || !can(user, "site.settings", { orgId: hq.orgId, siteId: hq.id })) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  let keys: Record<string, string> = {};
  try { keys = JSON.parse(process.env.AMEGO_KEYS ?? "{}"); } catch { /* 格式錯誤當成沒設定 */ }
  const targets: { label: string; cred: AmegoCred | null }[] = [
    { label: "光貿測試公司（12345678）", cred: AMEGO_TEST },
    ...Object.entries(SITES).map(([taxId, name]) => ({
      label: `${name}（${taxId}）`, cred: keys[taxId]?.trim() ? { taxId, appKey: keys[taxId].trim() } : null,
    })),
  ];
  const orderId = `PD-KEYCHECK-${Date.now()}`;
  const results = await Promise.all(targets.map(async (t) => {
    if (!t.cred) return { target: t.label, configured: false, verdict: "尚未設定 App Key（執行 scripts/gcp-amego-keys.sh）" };
    try {
      const r = await amegoPost(t.cred, "/json/invoice_query", { type: "order", order_id: orderId });
      const msg = `${r.code}：${r.msg}`;
      const bad = /簽|sign|ip|權限|授權|key|驗證/i.test(r.msg) && r.code !== 0;
      return { target: t.label, configured: true, code: r.code, msg: r.msg,
        verdict: r.code === 0 ? "通過（查詢成功）" : bad ? `設定有問題（${msg}）` : `通過（光貿回：${msg}，代表金鑰與 IP 都被接受）` };
    } catch (e) {
      return { target: t.label, configured: true, verdict: `連線失敗：${(e as Error).message}` };
    }
  }));
  return NextResponse.json({ checkedAt: new Date().toISOString(), note: "只查詢不存在的訂單，不會開立發票", results },
    { headers: { "cache-control": "no-store" } });
}
