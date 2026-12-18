-- 光貿電子發票串接（12/19）：記錄開在哪個環境（test＝光貿測試公司、production＝正式字軌）與隨機碼
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS vendor_env    TEXT CHECK (vendor_env IN ('test', 'production'));
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS random_number TEXT;
CREATE INDEX IF NOT EXISTS invoice_records_pending_idx ON invoice_records (created_at) WHERE status = 'pending';
