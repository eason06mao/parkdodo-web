import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { AMEGO_TEST, amegoPost, type AmegoCred } from "@/lib/einvoice/amego";
import { SITE_TAX_IDS, amegoKeys, einvoiceSites } from "@/lib/einvoice/sites";
import { siteRecords } from "@/lib/mock/tenancy";
import { can } from "@/lib/permissions";

// GET /api/einvoice/check：依站點檢查光貿設定（後台登入後才能用）。**只查詢一筆不存在的訂單，不會開立發票**；回應不含金鑰。
// 每站狀態：未啟用（不在 EINVOICE_SITES）／缺金鑰／金鑰錯誤或與統編不符／正常。
// 判斷方式：先用光貿公開的測試公司查一次當「基準」（查無資料時光貿回什麼）；各站回應與基準相同或成功 → 正常。
async function probe(cred: AmegoCred, orderId: string) {
  const r = await amegoPost(cred, "/json/invoice_query", { type: "order", order_id: orderId });
  return { code: r.code, msg: r.msg };
}

export async function GET() {
  const user = await getCurrentUser();
  const hq = siteRecords.find((s) => s.operationType === "hq_owned");
  if (!user || !hq || !can(user, "site.settings", { orgId: hq.orgId, siteId: hq.id })) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const orderId = `PDKEYCHECK${Date.now()}`;
  let baseline: { code: number; msg: string } | null = null;
  let baselineError: string | null = null;
  try { baseline = await probe(AMEGO_TEST, orderId); } catch (e) { baselineError = (e as Error).message; }

  const enabled = einvoiceSites();
  const keys = amegoKeys();
  const sites = await Promise.all(SITE_TAX_IDS.map(async (s) => {
    const base = { site: s.name, code: s.code, taxId: s.taxId };
    const key = keys[s.taxId]?.trim();
    if (!enabled.has(s.code)) {
      return { ...base, status: "未啟用", detail: `不在可開票清單（EINVOICE_SITES）；付款照收，發票待補開。${key ? "金鑰已設定。" : "金鑰也還沒設定。"}` };
    }
    if (!key) return { ...base, status: "缺金鑰", detail: "執行 scripts/gcp-amego-keys.sh 輸入這站的 App Key，並設 PROD_AMEGO_SECRETS=on" };
    try {
      const r = await probe({ taxId: s.taxId, appKey: key }, orderId);
      const same = baseline && r.code === baseline.code;
      return r.code === 0 || same
        ? { ...base, status: "正常", detail: `光貿接受金鑰與 IP（回應 ${r.code}：${r.msg}）` }
        : { ...base, status: "金鑰錯誤或與統編不符", detail: `光貿回 ${r.code}：${r.msg}（也可能是光貿「允許 IP」沒填 35.185.169.211）` };
    } catch (e) {
      return { ...base, status: "連線失敗", detail: (e as Error).message };
    }
  }));
  return NextResponse.json({
    checkedAt: new Date().toISOString(), note: "只查詢不存在的訂單，不會開立發票",
    baseline: baseline ?? { error: baselineError }, sites,
  }, { headers: { "cache-control": "no-store" } });
}
