-- 0022：場內監視器（錄影機通道）即時畫面（12/25 南屯加裝錄影機）
-- 工控機在心跳回報它設定好的監視器（settings.json extraCameras），雲端自動建立；
-- 後台按「開始看」才要求工控機傳畫面，跟車道即時影像同一套（只留最新一張）。
CREATE TABLE IF NOT EXISTS site_cameras (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id          UUID NOT NULL REFERENCES sites(id),
  code             TEXT NOT NULL,              -- CAM-1 …
  name             TEXT NOT NULL DEFAULT '',
  live_view_until  TIMESTAMPTZ,
  last_reported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (site_id, code)
);
CREATE TABLE IF NOT EXISTS camera_snapshots (
  camera_id   UUID PRIMARY KEY REFERENCES site_cameras(id) ON DELETE CASCADE,
  jpeg        BYTEA NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
