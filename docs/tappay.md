# TapPay（喬睿科技）串接說明

> 依據：TapPay Developer Document（Backend、Direct Pay - Frontend）、docs.tappaysdk.com、TapPay Portal（2026-12-14 查看）。
> 程式：`src/lib/payments/tappay/`（client／provider／charge）、`src/app/pay/TappayCard.tsx`、
> `src/app/api/pay/tappay/charge`、`src/app/api/payments/tappay/{notify,return}`。

## 付款流程
1. 車主在繳費頁按「前往付款」→ 建立訂單（`PAYMENT_PROVIDER=tappay` 時回傳 `kind: "tappay_card"`）。
2. 繳費頁顯示 **TapPay Fields**（卡號／有效期限／安全碼都在 TapPay 的 iframe，我們拿不到卡號）→ 取得 prime（90 秒、一次性）。
3. `/api/pay/tappay/charge` 用 prime 呼叫 Pay by Prime：`order_number`＝`bank_transaction_id`＝我們的訂單編號（唯一，防重複扣款）。
   - 不用 3D：status 0 即入帳、建立出場授權。
   - 用 3D（預設）：回傳 `payment_url`，車主到銀行驗證 → 導回 `/api/payments/tappay/return` → 付款結果頁查詢確認。
4. **Backend Notify 沒有簽章**：`/api/payments/tappay/notify` 只拿 `order_number` 找訂單，再用 Record API 查詢，以查詢結果入帳。
5. 卡片被拒 → 訂單失敗、提示車主改用其他卡片（重新建立訂單）。逾時／銀行系統錯誤／重複交易 → 訂單「確認中」，結果頁查詢補齊，不讓車主重複付款。

## 付款頁告知（TapPay 業務要求）
使用 TapPay 時，繳費頁與刷卡頁會顯示：
> 本公司採用喬睿科技 TapPay 金流交易系統，消費者刷卡時直接在銀行端系統中交易，本公司不會留下您的信用卡資料，以保障您的權益，資料傳輸過程採用嚴密的 SSL 2048bit 加密技術保護。

文字在 `src/lib/payments/tappay/provider.ts` 的 `TAPPAY_NOTICE`。

## 設定（業主操作）
| 設定 | 放哪裡 | 說明 |
|---|---|---|
| Partner Key | Secret Manager（`bash scripts/gcp-tappay-secrets.sh <專案>`） | **密鑰**，畫面不顯示輸入；不可貼聊天或 GitHub |
| `TAPPAY_SECRETS=on` | GitHub Variables（正式站加 `PROD_` 前綴） | 執行過上面腳本後設定 |
| `TAPPAY_APP_ID`、`TAPPAY_APP_KEY` | GitHub Variables | TapPay 後台「開發人員內容／應用程式」；前端用，公開 |
| `TAPPAY_MERCHANT_ID` | GitHub Variables | 「商家管理」的 Merchant ID（測試環境例：`62171653_CTBC`） |
| `TAPPAY_SITE_MERCHANTS` | GitHub Variables（選填） | 每站各自商家：`TXG001=… TXG002=…` |
| `TAPPAY_ENV` | GitHub Variables | `sandbox`（預設）或 `production` |
| `TAPPAY_3DS` | GitHub Variables（選填） | 預設開；設 `off` 才關閉 |
| `PAYMENT_PROVIDER` | GitHub Variables | `tappay` 才會改用 TapPay；沒設定＝統一金流 |

**伺服器 IP 綁定（必要）**：TapPay 後台「開發人員內容／系統設定／後台 IP 限制」要填 Cloud Run 的固定對外 IP（測試、正式分開），
否則 Pay by Prime 回 4／10002「IP mismatch」。固定 IP 用 `scripts/gcp-static-egress.sh`（Cloud NAT）：
先 `bash scripts/gcp-static-egress.sh parkdodo-prod-tw check`（只讀取），再 `... apply`，畫面印出的 IP 填 `<IP>/32`（IPv6 不用填）。

## Apple Pay／Google Pay（手機錢包）
車主按一下、用指紋或臉部確認就付完，不用輸入卡號、不走簡訊 3D 驗證。錢一樣走信用卡收單銀行，用同一個 Pay by Prime 扣款。
按鈕只在「有開通」且「手機支援」時出現：iPhone（Safari，iOS 16 以上其他瀏覽器也可）才有 Apple Pay，Android Chrome 才有 Google Pay；其他人照常看到信用卡欄位。

開通步驟（業主）：
1. **Apple Pay**：TapPay 後台「開通設置 → Apple Pay on the Web」填網站 `pay.parkdodo.tw`、同意聲明送出（TapPay 代辦，不用申請 Apple 開發者帳號）。
   TapPay 會寄信並給 **Apple merchant identifier**（`merchant.` 開頭），若有「網域驗證檔」請轉給 Claude 放到網站。
2. **Google Pay**：測試環境不需要商家 ID；正式環境要到 Google Pay & Wallet Console 申請 **Google 商家 ID**。
3. 問 TapPay 業務：Apple Pay／Google Pay 用信用卡同一個商家代號，還是另開商家（另開的話設下面的 `_APPLEPAY`／`_GOOGLEPAY`）。
4. GitHub Variables（正式站加 `PROD_` 前綴），然後部署：

| 變數 | 值 |
|---|---|
| `TAPPAY_WALLETS` | `applepay,googlepay`（只開一種就填一種） |
| `TAPPAY_APPLE_MERCHANT_ID` | TapPay 給的 `merchant.…` |
| `TAPPAY_GOOGLE_MERCHANT_ID` | Google 商家 ID（正式環境必填，沒填就不顯示 Google Pay） |
| `TAPPAY_MERCHANT_ID_APPLEPAY`／`_GOOGLEPAY` | 選填：錢包專用的 TapPay 商家代號。**有設才不走簡訊 3D 驗證**（專用商家只收該錢包，一般卡片會被拒）；沒設就跟信用卡共用商家、照信用卡的 3D 規定 |

後台付款紀錄的付款方式會記成「Apple Pay」「Google Pay」「信用卡」。

## 測試卡（Sandbox，有效期限填未來日期）
| 卡號 | CCV | 結果 |
|---|---|---|
| 4242 4242 4242 4242 | 123 | 成功（Visa） |
| 4716 3139 6829 4359 | 123 | 成功，走 3D 驗證（不需 OTP） |
| 4242 4216 0218 4242 | 123 | 10003 卡片錯誤（測「被拒」） |
| 4242 4222 0418 4242 | 123 | 10005 銀行系統錯誤（測「確認中」） |

## 待實測確認（Sandbox）
- `cardholder.phone_number` 目前送空字串、`name` 送車牌、`email` 送 service@parkdodo.tw：文件標示必填，需確認 Sandbox 是否接受。
- Record API 用 `order_number`＋時間區間查詢的回應格式。
- 3D 導回網址帶回的參數。
- TapPay 電子發票功能（後台有選單，費用與串接方式待業務說明）。


## 電子發票（光貿，12/19）
付款成功（TapPay 通知 → 反查確認 → 入帳）後，`src/lib/einvoice/issuer.ts` 立即向光貿 `/json/f0401` 開立；失敗由每分鐘的 `/api/cron/edge-offline` 重試（重試前先 `invoice_query` 用訂單編號查，避免重複開立），8 次後標記失敗。
- TapPay **測試環境**的付款：一律開在光貿**測試公司**（統編 12345678，文件公開），不用金鑰、不用真字軌。測試後台 https://invoice.amego.tw/（test@amego.tw）可看到開出的發票。
- TapPay **正式環境**：`bash scripts/gcp-amego-keys.sh parkdodo-prod-tw` 輸入兩站 App Key → GitHub Variables `PROD_AMEGO_SECRETS=on` → 部署。沒有金鑰的站先不開（留「待開立」）。
- 光貿後台「公司資訊 › API 資訊 › 允許 IP」填 `35.185.169.211`（Cloud Run 固定對外 IP）。
- 發票方式對應：手機條碼 3J0002；Email＝光貿會員載具 `amego`（並寄通知信）；捐贈 NPOBAN；統編＝B2B 分拆 5% 稅額＋寄 Email。
- 緊急停用：環境變數 `AMEGO=off`。

## LINE Pay、街口（12/20）
跳到 App 付款再回來：前端 `TPDirect.linePay／jkoPay.getPrime()` → `/api/pay/tappay/charge`（method=linepay／jkopay）→
Pay by Prime 帶 `result_url`、用**專用商家** → 回 `payment_url` → `TPDirect.redirect()` 開 App → 付完回 `/api/payments/tappay/return`，
TapPay 通知 `/api/payments/tappay/notify` → 一律查詢 Record API 確認才入帳（付款方式記 LINE Pay／街口支付）。
**開通方式（GitHub Variables，正式站）**：
- `PROD_TAPPAY_WALLETS` 加上 `linepay`、`jkopay`（例：`linepay,jkopay`）
- `PROD_TAPPAY_MERCHANT_ID_LINEPAY`、`PROD_TAPPAY_MERCHANT_ID_JKOPAY`：TapPay 後台該支付的 Merchant ID（測試／正式環境不同）
- 兩個都設了才會出現按鈕；改完「部署正式站」。
- **測試環境預設**（12/20）：`PROD_TAPPAY_ENV` 是 sandbox（或沒設）且沒設上面 Variables 時，部署自動用 `linepay,jkopay` 與 TapPay 測試商家 `62171653_LINEPAY`、`62171653_JKOPAY`。切正式環境後一定要設正式的 Merchant ID。

## 每日對帳與退款（12/24）
- 每分鐘排程（`/api/cron/edge-offline`）在**台北 13:30 之後每天跑一次**對帳（`src/lib/payments/reconcile.ts`，紀錄在 `reconcile_runs`），結果寄 service@parkdodo.tw；後台「發票待開」有「立即對帳」按鈕與最近 7 天結果。
- 比對最近 3 天 TapPay Record API（`listRecords`）↔ 系統訂單：TapPay 有成功但系統沒有、系統已付但 TapPay 沒有、金額不符 → 列為異常。
- **退款在 TapPay 後台操作**；對帳讀到 `refund_amount` 增加 → 訂單改「已退款／部分退款」（`refunded_amount`）→ 發票（`src/lib/einvoice/adjust.ts`）：
  未開立：全額退款改「不開立」、部分退款改用退款後金額開立；已開立：同一期全額退款 → 光貿作廢 `/json/f0501`；部分退款或跨期（光貿回 3050126／3050141）→ 折讓 `/json/g0401`（賣方折讓通知單，未稅＋稅額）。全部寫 audit_logs。
- ⚠️ g0401 的日期格式（AllowanceDate＝台北 yyyymmdd）與欄位依光貿錯誤代碼表與 MIG 4.0 推定，**尚未對光貿實際送過**；第一次真的退款後請看「發票待開」對帳結果或光貿後台確認。
