-- 0015：後台「即時影像」近即時快照
--   lanes.live_view_until：後台有人開著即時監控時，每次讀取把它往後延 20 秒；工控機取指令時看到就開始每 2 秒傳一張快照
--   lane_snapshots：每個車道只留最新一張（覆蓋寫入），不保存歷史、不進 Cloud Storage
ALTER TABLE lanes ADD COLUMN IF NOT EXISTS live_view_until TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS lane_snapshots (
  lane_id     UUID PRIMARY KEY REFERENCES lanes(id) ON DELETE CASCADE,
  jpeg        BYTEA NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
