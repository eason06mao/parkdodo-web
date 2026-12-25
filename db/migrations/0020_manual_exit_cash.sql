-- 0020：後台「人工出場」與現場現金收款（12/25 南屯：雷達未接、現場用遙控器放行、部分收現金）
CREATE TABLE IF NOT EXISTS cash_receipts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   UUID NOT NULL REFERENCES parking_sessions(id),
  site_id      UUID NOT NULL REFERENCES sites(id),
  amount       BIGINT NOT NULL CHECK (amount > 0),
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_by  TEXT NOT NULL,            -- 操作人（後台登入者名稱／Email）
  note         TEXT,
  invoice_note TEXT,                     -- 光貿手動開立的發票號碼（之後補填）
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_cash_receipts_site_time ON cash_receipts(site_id, received_at);
ALTER TABLE parking_sessions ADD COLUMN IF NOT EXISTS exit_note TEXT;
