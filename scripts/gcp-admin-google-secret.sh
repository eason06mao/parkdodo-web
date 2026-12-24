#!/usr/bin/env bash
# 把後台「用 Google 登入」的 OAuth 用戶端密鑰存進 Google Secret Manager（畫面不顯示）。
# 在 Google Cloud Shell 執行：
#   bash scripts/gcp-admin-google-secret.sh parkdodo-prod-tw
# 用戶端 ID（公開）另外設在 GitHub Variables：PROD_ADMIN_GOOGLE_CLIENT_ID；兩個都好了再設 PROD_ADMIN_GOOGLE=on。
set -euo pipefail

PROJECT_ID="${1:?請提供專案 ID，例如 parkdodo-prod-tw}"
RUN_SA="parkdodo-run@${PROJECT_ID}.iam.gserviceaccount.com"
NAME=admin-google-client-secret

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable secretmanager.googleapis.com >/dev/null

read -rsp "貼上 Google OAuth「用戶端密鑰」（畫面不會顯示），按 Enter：" SECRET; echo
[ -n "$SECRET" ] || { echo "沒有輸入，結束。"; exit 1; }
if gcloud secrets describe "$NAME" >/dev/null 2>&1; then
  printf '%s' "$SECRET" | gcloud secrets versions add "$NAME" --data-file=- >/dev/null
  echo "  ✓ $NAME 已更新"
else
  printf '%s' "$SECRET" | gcloud secrets create "$NAME" --replication-policy=automatic --data-file=- >/dev/null
  echo "  ✓ $NAME 已建立"
fi
unset SECRET
gcloud secrets add-iam-policy-binding "$NAME" --member "serviceAccount:$RUN_SA" --role roles/secretmanager.secretAccessor --quiet >/dev/null
echo "完成。"
