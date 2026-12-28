// 車牌相機斷線通知：每分鐘（cron edge-offline）檢查各車道相機最後一筆斷線／恢復事件。
// 斷線超過 1 分鐘、工控機本身在線 → 寄信一次；之後收到恢復 → 寄「已恢復」並寫明斷了多久。
// 工控機整台離線時不寄（工控機離線通知已涵蓋）。
import type { Pool } from "pg";
import { EDGE_ONLINE_SECONDS } from "../lanesDb";

export const CAMERA_DOWN_AFTER_SEC = 60;
type Mailer = (m: { subject: string; text: string }) => Promise<boolean>;

const fmt = (d: Date) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const laneLabel = (code: string, dir: string) => `${dir === "exit" ? "出口" : dir === "entry" ? "入口" : "車道"}（${code}）`;

export async function checkCameraOffline(db: Pool, send: Mailer, now = new Date()): Promise<{ down: string[]; recovered: string[] }> {
  const result = { down: [] as string[], recovered: [] as string[] };
  const rows = (await db.query(
    `SELECT l.id, l.code, l.direction, l.camera_alerted_at, s.name AS site_name,
            (g.last_seen_at > $1::timestamptz - make_interval(secs => $2)) AS gw_online,
            e.event_type, e.occurred_at,
            (SELECT count(*)::int FROM device_events d WHERE d.lane_id = l.id AND d.event_type = 'device_fault'
               AND d.occurred_at > $1::timestamptz - interval '24 hours') AS drops_24h
       FROM lanes l JOIN sites s ON s.id = l.site_id
       LEFT JOIN edge_gateways g ON g.id = l.edge_gateway_id AND g.status <> 'retired'
       LEFT JOIN LATERAL (
         SELECT event_type, occurred_at FROM device_events
          WHERE lane_id = l.id AND event_type IN ('device_fault','device_recovered')
          ORDER BY occurred_at DESC LIMIT 1) e ON true
      WHERE l.is_active`, [now, EDGE_ONLINE_SECONDS])).rows;
  for (const r of rows) {
    const where = `${r.site_name} ${laneLabel(r.code, r.direction)}`;
    if (r.event_type === "device_fault" && !r.camera_alerted_at && r.gw_online
        && now.getTime() - new Date(r.occurred_at).getTime() >= CAMERA_DOWN_AFTER_SEC * 1000) {
      const sent = await send({
        subject: `⚠️ ParkDodo 相機斷線：${where}`,
        text: `${where}的車牌相機從 ${fmt(new Date(r.occurred_at))} 起連不上（工控機本身在線）。\n`
          + `這段時間該口辨識不到車牌，入口不會自動開閘、出口無法自動放行，請留意現場（可用後台遠端開閘）。\n`
          + `過去 24 小時已斷線 ${r.drops_24h} 次。常見原因：網路線、接頭、相機電源。恢復後會再通知。`,
      });
      if (sent) { await db.query("UPDATE lanes SET camera_alerted_at = $2 WHERE id = $1", [r.id, now]); result.down.push(where); }
    } else if (r.camera_alerted_at && r.event_type === "device_recovered") {
      const downAt = new Date(r.camera_alerted_at).getTime() - CAMERA_DOWN_AFTER_SEC * 1000;
      const mins = Math.max(1, Math.round((new Date(r.occurred_at).getTime() - downAt) / 60_000));
      const sent = await send({
        subject: `✅ ParkDodo 相機已恢復：${where}`,
        text: `${where}的車牌相機已在 ${fmt(new Date(r.occurred_at))} 恢復連線，約斷了 ${mins} 分鐘。過去 24 小時共斷線 ${r.drops_24h} 次。`,
      });
      if (sent) { await db.query("UPDATE lanes SET camera_alerted_at = NULL WHERE id = $1", [r.id]); result.recovered.push(where); }
    }
  }
  return result;
}
