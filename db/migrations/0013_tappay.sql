-- 0013：金流商店帳號加入 TapPay（喬睿科技）
ALTER TABLE payment_provider_accounts DROP CONSTRAINT IF EXISTS payment_provider_accounts_provider_check;
ALTER TABLE payment_provider_accounts ADD CONSTRAINT payment_provider_accounts_provider_check CHECK (provider IN
  ('mock', 'payuni', 'tappay', 'line_pay', 'jkopay', 'credit_card', 'utaggo', 'cash'));
