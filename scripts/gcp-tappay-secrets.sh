#!/usr/bin/env bash
# 把 TapPay Partner Key 存進 Google Secret Manager，並讓 Cloud Run 讀得到。
# 在 Google Cloud Shell 執行：
#   bash scripts/gcp-tappay-secrets.sh parkdodo-staging      # 測試站（填 TapPay 後台「測試環境」的 Partner Key）
#   bash scripts/gcp-tappay-secrets.sh parkdodo-prod-tw      # 正式站（填「正式環境」的 Partner Key）
# Partner Key 用鍵盤輸入（畫面不顯示），不會寫進檔案、不會出現在指令紀錄。請勿貼到聊天或 GitHub。
# App ID、App Key、Merchant ID 是公開設定，放 GitHub Variables（見 docs/tappay.md）。
set -euo pipefail

PROJECT_ID="${1:?請提供專案 ID，例如 parkdodo-staging}"
RUN_SA="parkdodo-run@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable secretmanager.googleapis.com >/dev/null

echo "TapPay Partner Key（TapPay 後台 → 開發人員內容 → 系統設定）。輸入時畫面不會顯示文字。"
read -rsp "Partner Key：" KEY; echo
KEY=$(echo -n "$KEY" | tr -d '[:space:]')
[ -n "$KEY" ] || { echo "Partner Key 不能空白"; exit 1; }
case "$KEY" in partner_*) ;; *) echo "提醒：Partner Key 通常以 partner_ 開頭，請確認沒有複製到 App Key。"; read -rp "仍要儲存嗎？(y/N) " OK; [ "$OK" = "y" ] || exit 1;; esac

if gcloud secrets describe tappay-partner-key >/dev/null 2>&1; then
  printf '%s' "$KEY" | gcloud secrets versions add tappay-partner-key --data-file=- >/dev/null
else
  printf '%s' "$KEY" | gcloud secrets create tappay-partner-key --replication-policy=automatic --data-file=- >/dev/null
fi
unset KEY
gcloud secrets add-iam-policy-binding tappay-partner-key --member "serviceAccount:$RUN_SA" --role roles/secretmanager.secretAccessor --quiet >/dev/null
echo "  ✓ tappay-partner-key"
echo "完成。接著到 GitHub Variables 設定 TapPay（見 docs/tappay.md），再重新部署。"
