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
否則 Pay by Prime 回 4／10002「IP mismatch」。固定 IP 需另外設定（Cloud NAT）。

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
