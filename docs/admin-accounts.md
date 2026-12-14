# 後台個人帳號登入（密碼＋手機兩步驟驗證）

取代正式站目前的「共用門禁帳密」。啟用後：每個人用自己的電子郵件＋密碼登入，再輸入手機驗證 App 的 6 位數字；
遠端開閘、改費率等稽核紀錄記在本人名下。

## 安全規則
- 密碼至少 12 字元，用 scrypt 雜湊存放（看不到原文）。連續輸錯 5 次鎖 15 分鐘。
- 每次登入都要兩步驟驗證；同一組驗證碼不能用兩次；同一次登入驗證碼錯 5 次要重新輸入密碼。
- 手機驗證金鑰在資料庫裡是加密的（用 Secret Manager 的 `auth-secret`）。
- 登入有效 12 小時；登出或帳號停用立即失效。cookie 只存隨機代碼（HttpOnly、Secure）。
- 車主繳費頁、工控機、金流通知不受影響（照舊公開）。

## 啟用步驟（正式站，一次做一步）
1. **建立登入金鑰**（Cloud Shell，`parkdodo-prod-tw`）：`bash scripts/gcp-auth-secret.sh parkdodo-prod-tw`
   - 金鑰由電腦隨機產生，沒有人需要看到它。只做一次；已存在就不覆蓋。
2. GitHub Variables 新增 `PROD_AUTH_SECRETS` = `on` → 跑「部署正式站」。
3. 用目前的共用門禁進 **https://admin.parkdodo.tw/setup-admin**：填姓名、電子郵件、密碼 → 手機用
   Google Authenticator 掃 QR Code → 輸入 6 位數字 → 建立「總部管理員」。（只有在還沒有任何帳號時能用）
4. GitHub Variables 新增 `PROD_AUTH_ACCOUNTS` = `on` → 再跑一次「部署正式站」。
5. 打開 https://admin.parkdodo.tw/console → 會轉到登入頁 → 用新帳號＋驗證碼登入。
   - 側欄下方會顯示本人姓名與「登出」。

**回復**：把 `PROD_AUTH_ACCOUNTS` 改成 `off` 再部署，就回到共用門禁（帳號資料保留）。

## 注意
- 手機遺失：目前要請工程協助重設（第二階段會做「帳號權限」頁面：新增員工、停用、重設驗證）。
  建議建立帳號時，把 QR Code 同時掃進兩支手機，或保存手動金鑰在安全的地方。
- 測試站仍用整站門禁＋「預覽身分」切換，不受影響。
