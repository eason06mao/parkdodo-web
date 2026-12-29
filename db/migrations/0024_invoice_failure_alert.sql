-- 發票開立失敗主動寄信（12/29 業主）：記錄何時通知過，同一次失敗只寄一次；重新開立或修改載具後清空，再失敗會再通知
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS failure_alerted_at TIMESTAMPTZ;
