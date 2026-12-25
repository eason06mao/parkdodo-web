-- 只查詢、不改資料：南屯（TXG001）12/24 以前進場、仍顯示「在場」的紀錄，以及會一起刪掉的付款／發票
\echo '== 會刪除的進出紀錄 =='
SELECT s.plate_no AS 車牌, to_char(s.entry_at AT TIME ZONE 'Asia/Taipei', 'MM/DD HH24:MI') AS 進場, s.status AS 狀態, s.id
  FROM parking_sessions s JOIN sites st ON st.id = s.site_id
 WHERE st.code = 'TXG001' AND s.exit_at IS NULL AND s.status IN ('open','paid','exiting','exception')
   AND s.entry_at < '2026-12-24 00:00:00+08'
 ORDER BY s.entry_at;
\echo '== 一起刪除的付款、發票、退款筆數 =='
WITH t AS (SELECT s.id FROM parking_sessions s JOIN sites st ON st.id = s.site_id
            WHERE st.code = 'TXG001' AND s.exit_at IS NULL AND s.status IN ('open','paid','exiting','exception')
              AND s.entry_at < '2026-12-24 00:00:00+08')
SELECT (SELECT count(*) FROM payment_orders WHERE session_id IN (SELECT id FROM t)) AS 付款訂單,
       (SELECT count(*) FROM invoice_records i JOIN payment_orders p ON p.id = i.payment_order_id WHERE p.session_id IN (SELECT id FROM t)) AS 發票紀錄,
       (SELECT count(*) FROM refunds r JOIN payment_orders p ON p.id = r.payment_order_id WHERE p.session_id IN (SELECT id FROM t)) AS 退款,
       (SELECT count(*) FROM gate_commands WHERE session_id IN (SELECT id FROM t)) AS 開閘紀錄_保留但解除關聯;
