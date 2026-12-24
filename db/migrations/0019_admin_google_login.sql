-- 0019：後台改用「Google 登入」＋後台開通帳號（12/24 業主決定：不用手機驗證碼 App）
--   google_sub：第一次用 Google 登入時記下 Google 帳號 ID，之後同一個 Email 換成別的 Google 帳號就不能登入
--   invited_by／invited_at：誰在什麼時候開通這個帳號
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by UUID REFERENCES users(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_at TIMESTAMPTZ;
