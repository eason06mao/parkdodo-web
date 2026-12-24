# 後台個人帳號（Google 登入）

12/24 業主決定：後台用 **Google 帳號（Gmail）登入**，不用手機驗證碼 App；只有在「帳號權限」開通過的 Email 才能登入。
安全性靠 Google 帳號本身，建議每位使用者的 Gmail 開啟 Google 兩步驟驗證（管理員、財務一定要開）。

## 角色（`src/lib/accounts/admin.ts` 的 STAFF_ROLES）
| 角色 | 系統代碼 | 範圍 |
|---|---|---|
| 總部管理員 | hq_admin | 全部功能（帳號、費率、退款） |
| 營運主管 | hq_ops | 監控、遠端開閘、補登、例外；可限定站 |
| 現場值班 | hq_support | 指定站的即時監控、遠端開閘、進出紀錄；可限定站 |
| 財務 | hq_finance | 營收、電子發票、對帳、退款；不能開閘 |

規則：只有總部管理員能管帳號；不能改自己；至少保留一位總部管理員；改角色、停用、重設 Google 後對方立即登出。
同一個 Email 第一次登入會綁定那個 Google 帳號，之後換帳號要管理員按「重設 Google」。全部操作寫入 audit_logs。

## 啟用步驟（正式站，一次一步）
1. **登入金鑰**（Cloud Shell）：`bash scripts/gcp-auth-secret.sh parkdodo-prod-tw` → GitHub Variable `PROD_AUTH_SECRETS=on`
2. **Google OAuth 用戶端**（Google Cloud Console → parkdodo-prod-tw → API 和服務）：
   - OAuth 同意畫面：類型「外部」、應用程式名稱「車格多多後台」、支援 Email service@parkdodo.tw；發布狀態改「正式版」（只要 openid/email/profile，不需 Google 審查）
   - 憑證 → 建立「OAuth 用戶端 ID」→ 網頁應用程式；已授權的重新導向 URI：`https://admin.parkdodo.tw/api/auth/google/callback`
   - 用戶端 ID 設 GitHub Variable `PROD_ADMIN_GOOGLE_CLIENT_ID`；用戶端密鑰用 `bash scripts/gcp-admin-google-secret.sh parkdodo-prod-tw` 存進 Secret Manager
   - GitHub Variable `PROD_ADMIN_GOOGLE=on`
3. 第一個管理員：預設 `eason.mao06@gmail.com`（可用 `PROD_AUTH_BOOTSTRAP_ADMINS` 改，逗號分隔），第一次 Google 登入時自動建立。
4. GitHub Variable `PROD_AUTH_ACCOUNTS=on` → 部署 → 後台改成 Google 登入（共用門禁 ADMIN_GATE 不再用於後台；車主頁面照舊公開）。
5. 管理員到「帳號權限」→「開通帳號」新增員工 Gmail（需要 SMTP_PASS 才會寄通知信；沒寄出時畫面會提示自行通知）。

舊的「密碼＋驗證碼」登入（/setup-admin、/api/auth/login、/api/auth/mfa）程式仍保留，Google 登入設定好之後登入頁只顯示 Google 按鈕。
