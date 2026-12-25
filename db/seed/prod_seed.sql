-- 正式站基本資料（可重複執行）：公司、總部管理帳號、兩個營運站（車道、相機、顯示卡、費率）。
-- 沒有任何示範車輛或示範帳號。站點 id 與後台目前使用的站點設定相同。
-- 相機 IP、地址、車位數：現場確認後在後台修改。
BEGIN;

INSERT INTO organizations (id, org_type, name, status) VALUES
  ('00000000-0000-4000-8000-000000000001', 'hq', '車格跳動有限公司', 'active')
ON CONFLICT (id) DO NOTHING;
UPDATE organizations SET code = 'org-hq' WHERE id = '00000000-0000-4000-8000-000000000001' AND code IS NULL;

INSERT INTO users (id, email, display_name, status) VALUES
  ('00000000-0000-4000-8000-000000000101', 'service@parkdodo.tw', '總部管理員', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO user_role_bindings (user_id, org_id, role_code)
SELECT '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'hq_admin'
WHERE NOT EXISTS (SELECT 1 FROM user_role_bindings b WHERE b.user_id = '00000000-0000-4000-8000-000000000101' AND b.role_code = 'hq_admin' AND b.revoked_at IS NULL);

INSERT INTO sites (id, org_id, code, name, operation_type, collection_mode, address, city, district, total_spaces, status,
                   invoice_seller_tax_id, invoice_seller_name) VALUES
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000001', 'TXG001', '台中南屯停車場',
   'hq_owned', 'hq_collect', '臺中市南屯區（地址待補）', '臺中市', '南屯區', 0, 'trial', '61079159', '車格跳動有限公司台中南屯停車場'),
  ('00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000001', 'TXG002', '台中沙鹿停車場',
   'hq_owned', 'hq_collect', '臺中市沙鹿區（地址待補）', '臺中市', '沙鹿區', 0, 'trial', '61082892', '車格跳動有限公司台中沙鹿停車場')
ON CONFLICT (id) DO NOTHING;

INSERT INTO lanes (id, site_id, code, direction) VALUES
  ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'IN-1',  'entry'),
  ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000201', 'OUT-1', 'exit'),
  ('00000000-0000-4000-8000-000000000311', '00000000-0000-4000-8000-000000000202', 'IN-1',  'entry'),
  ('00000000-0000-4000-8000-000000000312', '00000000-0000-4000-8000-000000000202', 'OUT-1', 'exit')
ON CONFLICT (id) DO NOTHING;

-- 柵欄由相機繼電器（IO1）控制；雷達「已通過」接相機 IO 輸入 1；FK 顯示卡接相機 RS-485（地址 100）。IP 為預設值，現場確認後修改。
INSERT INTO devices (id, site_id, lane_id, device_type, vendor, model, ip_address, rs485_address, connection, capabilities) VALUES
  ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000301',
   'lpr_camera', 'ICE', '車牌辨識攝影機', '192.168.57.100', NULL, '{"gate_relay":0,"pass_io_input":1}', '{open_gate,io_input,rs485_passthrough}'),
  ('00000000-0000-4000-8000-000000000402', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000301',
   'led_voice_card', 'FK', '顯示語音卡', NULL, 100, '{"via_camera_485":true}', '{text,voice}'),
  ('00000000-0000-4000-8000-000000000403', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000302',
   'lpr_camera', 'ICE', '車牌辨識攝影機', '192.168.56.100', NULL, '{"gate_relay":0,"pass_io_input":1}', '{open_gate,io_input,rs485_passthrough}'),
  ('00000000-0000-4000-8000-000000000404', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000302',
   'led_voice_card', 'FK', '顯示語音卡', NULL, 100, '{"via_camera_485":true}', '{text,voice,qr}'),
  ('00000000-0000-4000-8000-000000000411', '00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000311',
   'lpr_camera', 'ICE', '車牌辨識攝影機', '192.168.57.100', NULL, '{"gate_relay":0,"pass_io_input":1}', '{open_gate,io_input,rs485_passthrough}'),
  ('00000000-0000-4000-8000-000000000412', '00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000311',
   'led_voice_card', 'FK', '顯示語音卡', NULL, 100, '{"via_camera_485":true}', '{text,voice}'),
  ('00000000-0000-4000-8000-000000000413', '00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000312',
   'lpr_camera', 'ICE', '車牌辨識攝影機', '192.168.56.100', NULL, '{"gate_relay":0,"pass_io_input":1}', '{open_gate,io_input,rs485_passthrough}'),
  ('00000000-0000-4000-8000-000000000414', '00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000312',
   'led_voice_card', 'FK', '顯示語音卡', NULL, 100, '{"via_camera_485":true}', '{text,voice,qr}')
ON CONFLICT (id) DO NOTHING;

-- 費率（與 src/lib/billing/fee.ts 的 DEFAULT_PLAN 相同）：免費 10 分鐘，每 30 分鐘 30 元，付款後 15 分鐘內離場
INSERT INTO fee_rate_versions (id, site_id, version_no, rules, effective_from, approved_by) VALUES
  ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000201', 1,
   '{"base":{"freeMinutes":10,"unitMinutes":30,"unitPrice":30,"precision":"minute","dailyCap":null,"capWindow":"calendar_day","exitGraceMinutes":15,"promoMode":"entry_time","overstayMode":"recalc_from_entry"},"promotions":[]}',
   '2026-11-01T00:00:00+08:00', '00000000-0000-4000-8000-000000000101'),
  ('00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000202', 1,
   '{"base":{"freeMinutes":10,"unitMinutes":30,"unitPrice":30,"precision":"minute","dailyCap":null,"capWindow":"calendar_day","exitGraceMinutes":15,"promoMode":"entry_time","overstayMode":"recalc_from_entry"},"promotions":[]}',
   '2026-11-01T00:00:00+08:00', '00000000-0000-4000-8000-000000000101')
ON CONFLICT (id) DO NOTHING;

-- 補上場站地址與車位數（業主 2026-11-15 提供）。只在仍是「地址待補」時更新，之後在後台改過的不會被蓋掉。
UPDATE sites SET address = '408臺中市南屯區惠中里大墩十二街458號', total_spaces = 30
 WHERE id = '00000000-0000-4000-8000-000000000201' AND address LIKE '%待補%';
UPDATE sites SET address = '433臺中市沙鹿區竹林里中山路128-33號', total_spaces = 30
 WHERE id = '00000000-0000-4000-8000-000000000202' AND address LIKE '%待補%';

-- 相機網段改 192.168.55.x（2026-12-12 南屯相機實際出廠 IP 為 192.168.55.100）：入口 192.168.55.100（IPC Ethernet 4）、出口 192.168.56.100（IPC Ethernet 3），兩台直接插 IPC 不經交換器。
-- 只改仍是舊預設值（192.168.1.x）的相機，之後在後台改過的不會被蓋掉；有改到就讓該站工控機重新下載設定。
WITH upd AS (
  UPDATE devices d SET ip_address = CASE WHEN l.direction = 'exit' THEN '192.168.56.100'::inet ELSE '192.168.55.100'::inet END
    FROM lanes l
   WHERE l.id = d.lane_id AND d.device_type = 'lpr_camera'
     AND d.ip_address IN ('192.168.1.100', '192.168.1.101', '192.168.55.101')
     AND d.id IN ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000403',
                  '00000000-0000-4000-8000-000000000411', '00000000-0000-4000-8000-000000000413')
  RETURNING d.site_id)
UPDATE edge_gateways SET config_version = config_version + 1
 WHERE status <> 'retired' AND site_id IN (SELECT site_id FROM upd);

COMMIT;

-- 2026-12-14 業主確認兩站費率（與場內看板一致）：免費 10 分鐘、每半小時 20 元、入場起每 12 小時最高 180 元（超過 12 小時重新累計）。
-- 只在該站目前生效的費率仍是最早的預設值（每 30 分鐘 30 元、不設上限）時才改；之後在後台改過的不會被蓋掉。
-- 新版本從現在起生效；已在場內的車仍依入場時的費率計算。有改到就讓該站工控機重新下載設定。
WITH cur AS (
  SELECT v.id, v.site_id FROM fee_rate_versions v JOIN sites s ON s.id = v.site_id
   WHERE s.code IN ('TXG001', 'TXG002') AND v.effective_to IS NULL
     AND (v.rules->'base'->>'unitPrice')::int = 30 AND jsonb_typeof(v.rules->'base'->'dailyCap') = 'null'
), closed AS (
  UPDATE fee_rate_versions SET effective_to = now() WHERE id IN (SELECT id FROM cur) RETURNING site_id
), ins AS (
  INSERT INTO fee_rate_versions (site_id, version_no, rules, effective_from)
  SELECT c.site_id, (SELECT max(version_no) + 1 FROM fee_rate_versions WHERE site_id = c.site_id),
    '{"base":{"freeMinutes":10,"unitMinutes":30,"unitPrice":20,"precision":"minute","dailyCap":180,"capWindow":"rolling_12h","exitGraceMinutes":15,"promoMode":"entry_time","overstayMode":"recalc_from_entry"},"promotions":[]}',
    now()
  FROM closed c RETURNING site_id
)
UPDATE edge_gateways SET config_version = config_version + 1 WHERE status <> 'retired' AND site_id IN (SELECT site_id FROM ins);

-- 2026-12-15 南屯實測：現場上網路由器（TP-Link）也用 192.168.55.x，入口相機改到 192.168.57.100 才不會跟上網打架。
-- 入口 192.168.57.100（IPC Ethernet 2 = 192.168.57.200）、出口 192.168.56.100（IPC Ethernet 4 = 192.168.56.200）。
-- 只改仍是 192.168.55.100 或更早預設值的入口相機；後台改過的不會被蓋掉；有改到就讓該站工控機重新下載設定。
WITH upd57 AS (
  UPDATE devices d SET ip_address = '192.168.57.100'::inet
    FROM lanes l
   WHERE l.id = d.lane_id AND d.device_type = 'lpr_camera' AND l.direction <> 'exit'
     AND d.ip_address IN ('192.168.55.100', '192.168.1.100', '192.168.1.101', '192.168.55.101')
     AND d.id IN ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000403',
                  '00000000-0000-4000-8000-000000000411', '00000000-0000-4000-8000-000000000413')
  RETURNING d.site_id)
UPDATE edge_gateways SET config_version = config_version + 1
 WHERE status <> 'retired' AND site_id IN (SELECT site_id FROM upd57);

-- 2026-12-25 業主：南屯（TXG001）依場內看板改費率——平日每半小時 25 元、當日最高 200 元（自入場起算至當日 24:00，跨日重新計費）；
-- 假日（週六日＋國定假日，依人事總處辦公日曆表，src/lib/billing/holidays.ts）每半小時 30 元、無上限；前 10 分鐘免費；付款後 15 分鐘內離場。
-- 跨日每天分開算。只在南屯目前生效的費率還是 12/14 那版（每半小時 20 元、沒有假日設定）時才換；已在場內的車仍依入場時的費率。
WITH cur AS (
  SELECT v.id, v.site_id FROM fee_rate_versions v JOIN sites s ON s.id = v.site_id
   WHERE s.code = 'TXG001' AND v.effective_to IS NULL
     AND (v.rules->'base'->>'unitPrice')::int = 20 AND v.rules->'base'->'holiday' IS NULL
), closed AS (
  UPDATE fee_rate_versions SET effective_to = now() WHERE id IN (SELECT id FROM cur) RETURNING site_id
), ins AS (
  INSERT INTO fee_rate_versions (site_id, version_no, rules, effective_from)
  SELECT c.site_id, (SELECT max(version_no) + 1 FROM fee_rate_versions WHERE site_id = c.site_id),
    '{"base":{"freeMinutes":10,"unitMinutes":30,"unitPrice":25,"precision":"minute","dailyCap":200,"capWindow":"calendar_day","exitGraceMinutes":15,"promoMode":"entry_time","overstayMode":"recalc_from_entry","holiday":{"unitPrice":30,"dailyCap":null,"dates":["2026-12-25","2027-01-01","2027-02-04","2027-02-05","2027-02-08","2027-02-09","2027-02-10","2027-03-01","2027-04-05","2027-04-06","2027-04-30","2027-06-09","2027-09-15","2027-09-28","2027-10-11","2027-10-25","2027-12-24","2027-12-31"],"workdays":[]}},"promotions":[]}',
    now()
  FROM closed c RETURNING site_id
)
UPDATE edge_gateways SET config_version = config_version + 1 WHERE status <> 'retired' AND site_id IN (SELECT site_id FROM ins);

-- 2026-12-25 南屯：雷達「已通過」還沒接，出場一直沒記錄、場內車數只增不減。程式改成「出口柵欄打開就視為離場」；
-- 這裡補結案「改版前」已經從出口開閘離開的車（出口有開閘紀錄、且在入場之後）。可重複執行（已結案的不會再動）。
WITH gone AS (
  SELECT DISTINCT ON (s.id) s.id, s.site_id, d.occurred_at, d.lane_id, d.event_uid
    FROM parking_sessions s
    JOIN device_events d ON d.site_id = s.site_id AND d.event_type = 'gate_opened' AND d.occurred_at > s.entry_at
                         AND (d.payload->>'plate' = s.plate_no OR d.payload->>'sessionId' = s.id::text)
    JOIN lanes l ON l.id = d.lane_id AND l.direction = 'exit'
   WHERE s.status IN ('open','paid','exiting') AND s.exit_at IS NULL
   ORDER BY s.id, d.occurred_at
), upd AS (
  UPDATE parking_sessions p SET status = 'closed', exit_at = g.occurred_at, exit_lane_id = g.lane_id, exit_event_uid = g.event_uid, updated_at = now()
    FROM gone g WHERE p.id = g.id RETURNING p.site_id
)
UPDATE edge_gateways SET config_version = config_version + 1 WHERE status <> 'retired' AND site_id IN (SELECT site_id FROM upd);
