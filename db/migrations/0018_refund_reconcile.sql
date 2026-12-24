-- TapPay 退款連動電子發票＋每日對帳（12/24 業主）
-- 退款在 TapPay 後台操作；系統由對帳（Record API 的 refund_amount）偵測，更新訂單並作廢／折讓發票
INSERT INTO payment_order_transitions VALUES
  ('paid', 'refunded'), ('paid', 'partially_refunded'), ('partially_refunded', 'refunded')
ON CONFLICT DO NOTHING;

ALTER TABLE payment_orders  ADD COLUMN IF NOT EXISTS refunded_amount BIGINT NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0);
ALTER TABLE payment_orders  ADD COLUMN IF NOT EXISTS refunded_at     TIMESTAMPTZ;

-- 發票處理退款：作廢（同期、全額）或折讓（部分退款、跨期）
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS allowance_amount BIGINT NOT NULL DEFAULT 0 CHECK (allowance_amount >= 0);
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS allowance_numbers TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS voided_at        TIMESTAMPTZ;
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS adjust_error     TEXT;
ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS adjust_retry     INTEGER NOT NULL DEFAULT 0;

-- 每日對帳結果（每天一筆，避免重跑）
CREATE TABLE IF NOT EXISTS reconcile_runs (
  run_date   DATE PRIMARY KEY,
  ran_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ok         BOOLEAN NOT NULL DEFAULT false,
  summary    JSONB NOT NULL DEFAULT '{}'
);
