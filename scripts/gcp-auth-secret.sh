#!/usr/bin/env bash
# 產生「後台登入金鑰」AUTH_SECRET（隨機 48 位元組），存進 Google Secret Manager，讓 Cloud Run 讀得到。
# 用途：加密每個帳號的兩步驟驗證金鑰。金鑰由電腦隨機產生，畫面不顯示、沒有人需要知道。
# 在 Google Cloud Shell 執行：
#   bash scripts/gcp-auth-secret.sh parkdodo-prod-tw
# ⚠️ 只執行一次。已經存在就不會覆蓋（覆蓋後所有人的手機驗證都要重設）。
set -euo pipefail

PROJECT_ID="${1:?請提供專案 ID，例如 parkdodo-prod-tw}"
RUN_SA="parkdodo-run@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable secretmanager.googleapis.com >/dev/null

if gcloud secrets describe auth-secret >/dev/null 2>&1; then
  echo "  ✓ auth-secret 已存在（不覆蓋）"
else
  head -c 48 /dev/urandom | base64 | tr -d '\n' | gcloud secrets create auth-secret --replication-policy=automatic --data-file=- >/dev/null
  echo "  ✓ auth-secret 已建立"
fi
gcloud secrets add-iam-policy-binding auth-secret --member "serviceAccount:$RUN_SA" --role roles/secretmanager.secretAccessor --quiet >/dev/null
echo "完成。接著到 GitHub Variables 新增 PROD_AUTH_SECRETS=on，再部署正式站。"
