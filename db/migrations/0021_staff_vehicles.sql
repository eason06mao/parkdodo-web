-- 0021：管理人員車輛名單（12/25 業主：自己的車不收費、不算營運、不佔車位）
-- 名單上的車：入場自動開閘、停車紀錄記為「特殊通行」（session_type = exempt）、出場不收費自動開閘；
-- 不列入工控機的場內車數（剩餘車位）與營運戰情板。
CREATE TABLE IF NOT EXISTS staff_vehicles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id     UUID NOT NULL REFERENCES sites(id),
  plate_no    TEXT NOT NULL,              -- 正規化車牌（大寫、去掉 -）
  label       TEXT NOT NULL DEFAULT '',   -- 例：CEO、維修人員
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (site_id, plate_no)
);
