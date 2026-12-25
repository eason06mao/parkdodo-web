-- ⚠️ 會刪資料：沙鹿（TXG002）12/25 以前進場、仍顯示「在場」的紀錄（業主 12/25 要求）。
-- 整批在一個交易裡：任何一步失敗就全部取消。開閘、例外紀錄保留，只解除與這些進出紀錄的關聯。
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS
  SELECT s.id, s.plate_no FROM parking_sessions s JOIN sites st ON st.id = s.site_id
   WHERE st.code = 'TXG002' AND s.exit_at IS NULL AND s.status IN ('open','paid','exiting','exception')
     AND s.entry_at < '2026-12-25 00:00:00+08';
CREATE TEMP TABLE o ON COMMIT DROP AS SELECT id FROM payment_orders WHERE session_id IN (SELECT id FROM t);
\echo '== 要刪除的車牌 =='
SELECT plate_no AS 車牌 FROM t ORDER BY plate_no;
UPDATE gate_commands SET session_id = NULL WHERE session_id IN (SELECT id FROM t);
UPDATE ops_incidents SET session_id = NULL WHERE session_id IN (SELECT id FROM t);
DELETE FROM invoice_records WHERE payment_order_id IN (SELECT id FROM o);
DELETE FROM exit_authorizations WHERE session_id IN (SELECT id FROM t) OR payment_order_id IN (SELECT id FROM o);
DELETE FROM refunds WHERE payment_order_id IN (SELECT id FROM o);
DELETE FROM payment_transactions WHERE payment_order_id IN (SELECT id FROM o);
DELETE FROM utaggo_charges WHERE session_id IN (SELECT id FROM t);
DELETE FROM payment_orders WHERE id IN (SELECT id FROM o);
DELETE FROM discount_redemptions WHERE session_id IN (SELECT id FROM t);
DELETE FROM parking_fee_quotes WHERE session_id IN (SELECT id FROM t);
DELETE FROM parking_sessions WHERE id IN (SELECT id FROM t);
INSERT INTO audit_logs (actor_type, actor_id, action, target_type, after_value)
  SELECT 'system', 'owner-request', 'session.deleted_by_owner_request', 'parking_session',
         jsonb_build_object('plates', (SELECT jsonb_agg(plate_no) FROM t), 'reason', '業主 12/25 要求刪除沙鹿 12/25 以前未出場紀錄');
COMMIT;
\echo '== 完成 =='
