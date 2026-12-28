// 站點管理資料：有資料庫時用資料庫的真實資料蓋掉示範資料（12/28 業主：車格數要跟「顯示板文字」設定連動）。
// 站點 id 仍沿用原本的 site-001 等（網址、其他頁面都用它）；以站點代碼對應資料庫。
// 資料庫沒有的示範站（例：示範二號站）在正式站不顯示。
import { dbConfigured, pool } from "./db";
import { EDGE_ONLINE_SECONDS, laneName } from "./lanesDb";
import type { DeviceInfo, EdgeGatewayInfo, SiteRecord, SiteStatus } from "./types";

interface DbSite {
  code: string; name: string; address: string; city: string | null; district: string | null;
  total_spaces: number; status: SiteStatus; opened_at: string | null;
  invoice_seller_tax_id: string | null; invoice_seller_name: string | null;
  lanes: { code: string; direction: string; cameraDown: boolean }[];
  gw: { name: string; model: string | null; agentVersion: string | null; status: string; lastSeenAt: string | null } | null;
}

let cache: { at: number; rows: Map<string, DbSite> } | null = null;

async function loadDbSites(): Promise<Map<string, DbSite> | null> {
  if (!dbConfigured()) return null;
  if (cache && Date.now() - cache.at < 5_000) return cache.rows;
  try {
    const rows = (await pool().query(
      `SELECT s.code, s.name, s.address, s.city, s.district, s.total_spaces, s.status, s.opened_at::text AS opened_at,
              s.invoice_seller_tax_id, s.invoice_seller_name,
              COALESCE((SELECT json_agg(json_build_object('code', l.code, 'direction', l.direction, 'cameraDown', l.camera_alerted_at IS NOT NULL)
                          ORDER BY CASE l.direction WHEN 'entry' THEN 0 WHEN 'exit' THEN 1 ELSE 2 END, l.code)
                          FROM lanes l WHERE l.site_id = s.id AND l.is_active), '[]'::json) AS lanes,
              (SELECT json_build_object('name', g.name, 'model', g.hardware_model, 'agentVersion', g.agent_version,
                        'status', g.status, 'lastSeenAt', g.last_seen_at)
                 FROM edge_gateways g WHERE g.site_id = s.id AND g.status <> 'retired'
                 ORDER BY g.last_seen_at DESC NULLS LAST LIMIT 1) AS gw
         FROM sites s`)).rows as DbSite[];
    const map = new Map(rows.map((r) => [r.code, r]));
    cache = { at: Date.now(), rows: map };
    return map;
  } catch (e) {
    console.error("[site records db]", e);
    return null;
  }
}

function edgeInfo(g: DbSite["gw"]): EdgeGatewayInfo {
  if (!g) return { name: "待配對", status: "provisioning" };
  const fresh = !!g.lastSeenAt && Date.now() - new Date(g.lastSeenAt).getTime() < EDGE_ONLINE_SECONDS * 1000;
  return {
    name: g.name, model: g.model ?? undefined, agentVersion: g.agentVersion ?? undefined,
    status: !g.lastSeenAt ? "provisioning" : fresh ? "online" : "offline",
    lastSeenAt: g.lastSeenAt ? new Date(g.lastSeenAt).toISOString() : undefined,
  };
}

function merge(base: SiteRecord, d: DbSite): SiteRecord {
  const edge = edgeInfo(d.gw);
  // 設備清單：只列資料庫知道的車牌辨識相機（每條車道一台）；其他設備資料庫沒有紀錄，不再顯示示範內容
  const devices: DeviceInfo[] = d.lanes.map((l, i) => ({
    id: `cam-${i}`, laneCode: l.code, type: "lpr_camera", vendor: "ICE", model: "車牌辨識攝影機",
    status: edge.status !== "online" ? "unknown" : l.cameraDown ? "offline" : "online",
  }));
  return {
    ...base,
    name: d.name,
    address: d.address || base.address,
    city: d.city ?? base.city,
    district: d.district ?? base.district,
    totalSpaces: Number(d.total_spaces),
    status: d.status,
    openedAt: d.opened_at ?? base.openedAt,
    invoiceSeller: d.invoice_seller_tax_id ? { taxId: d.invoice_seller_tax_id, name: d.invoice_seller_name ?? "" } : base.invoiceSeller,
    lanes: d.lanes.map((l) => ({ code: l.code, name: laneName(l.code, l.direction), direction: l.direction === "exit" ? "exit" : "entry" })),
    edge,
    devices,
  };
}

/** 有資料庫：回傳以資料庫為準的站點清單；沒有資料庫：原樣回傳示範資料 */
export async function withLiveSites(records: SiteRecord[]): Promise<SiteRecord[]> {
  const db = await loadDbSites();
  if (!db) return records;
  return records.filter((r) => db.has(r.code)).map((r) => merge(r, db.get(r.code)!));
}

/** 資料庫裡有站點時，示範組織（沒有任何真實站點的）不顯示 */
export async function liveOrgIds(records: SiteRecord[]): Promise<Set<string> | null> {
  const db = await loadDbSites();
  if (!db) return null;
  return new Set(records.filter((r) => db.has(r.code)).map((r) => r.orgId));
}
