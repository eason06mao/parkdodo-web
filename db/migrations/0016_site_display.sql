-- LED 顯示板文字與剩餘車位設定（每站一筆）。沒有資料時，雲端與工控機都用程式內的預設值。
CREATE TABLE IF NOT EXISTS site_display_settings (
  site_id            UUID PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  texts              JSONB NOT NULL DEFAULT '{}'::jsonb,       -- {"entry_idle":["空位 {剩餘}","",""], ...}（第 2–4 行）
  monthly_reserve    INTEGER NOT NULL DEFAULT 0 CHECK (monthly_reserve >= 0),
  reserve_from       TIME NOT NULL DEFAULT '17:30',
  reserve_until      TIME NOT NULL DEFAULT '08:00',
  full_blocks_entry  BOOLEAN NOT NULL DEFAULT false,  -- 場內車數驗證準確後才開
  updated_by         UUID REFERENCES users(id),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
