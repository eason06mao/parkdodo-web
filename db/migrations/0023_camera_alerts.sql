-- 0023：車牌相機斷線通知（12/28 業主）。工控機在相機斷線／恢復時送 device_fault／device_recovered 事件，
-- 斷線超過 1 分鐘寄信，恢復再寄一封；camera_alerted_at 記錄已寄出斷線通知、尚未恢復。
ALTER TABLE lanes ADD COLUMN IF NOT EXISTS camera_alerted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS ix_device_events_lane_type_time ON device_events(lane_id, event_type, occurred_at DESC);
