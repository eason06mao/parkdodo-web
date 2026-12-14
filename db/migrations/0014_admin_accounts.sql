-- 0014：後台個人帳號登入（密碼＋兩步驟驗證）
--   locked_until：連續輸錯密碼 5 次鎖 15 分鐘
--   mfa_last_step：最後一次用過的驗證碼時間窗，擋同一組驗證碼重複使用
--   user_sessions.mfa_attempts：同一次登入驗證碼輸錯 5 次就作廢，要重新輸入密碼
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS mfa_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS ix_user_sessions_user ON user_sessions(user_id) WHERE revoked_at IS NULL;
