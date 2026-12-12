#!/usr/bin/env bash
# 車牌照片保存 90 天：在 Cloud Storage 照片 bucket 設定「90 天後自動刪除」。
# 用法（Cloud Shell）：bash scripts/gcp-photo-retention.sh <專案> [Cloud Run 服務名稱，預設 parkdodo]
#   正式站：bash scripts/gcp-photo-retention.sh parkdodo-prod-tw
#   測試站：bash scripts/gcp-photo-retention.sh parkdodo-staging parkdodo-staging
# 重複執行沒關係（只會覆寫成同一條規則）。後台在 90 天後也不再列出照片（src/lib/sessionPhotos.ts）。
set -euo pipefail
PROJECT="${1:?請輸入專案，例如 parkdodo-prod-tw}"
SERVICE="${2:-parkdodo}"
BUCKET=$(gcloud run services describe "$SERVICE" --region asia-east1 --project "$PROJECT" \
  --format=json | python3 -c 'import json,sys; e=json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env",[]); print(next((x.get("value","").strip() for x in e if x["name"]=="EDGE_IMAGE_BUCKET"),""))')
if [ -z "$BUCKET" ]; then echo "找不到 EDGE_IMAGE_BUCKET（服務 $SERVICE 沒設定照片 bucket），沒有變更。"; exit 1; fi
echo "照片 bucket：gs://$BUCKET"
TMP=$(mktemp)
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":90}}]}' > "$TMP"
gcloud storage buckets update "gs://$BUCKET" --project "$PROJECT" --lifecycle-file="$TMP"
rm -f "$TMP"
echo "目前規則："
gcloud storage buckets describe "gs://$BUCKET" --project "$PROJECT" --format="json(lifecycle_config)"
echo "完成：照片上傳 90 天後自動刪除。"
