#!/usr/bin/env bash
# 網站監測：Google 從世界各地每分鐘檢查繳費頁，連續 2 分鐘打不開就寄信到 service@parkdodo.tw。
# 在 Google Cloud Shell 執行（可重複執行，已存在的不會重建）：
#   bash scripts/gcp-uptime-check.sh parkdodo-prod-tw
# 檢查兩項：
#   1. https://pay.parkdodo.tw/pay              繳費頁打得開
#   2. https://pay.parkdodo.tw/api/pay/health   網站＋資料庫都正常（回 ok）
set -euo pipefail

PROJECT_ID="${1:?請提供專案 ID，例如 parkdodo-prod-tw}"
EMAIL="${ALERT_EMAIL:-service@parkdodo.tw}"
gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable monitoring.googleapis.com >/dev/null

# 通知管道（Email）
CH=$(gcloud beta monitoring channels list --filter="type=\"email\" AND labels.email_address=\"$EMAIL\"" --format="value(name)" | head -1)
if [ -z "$CH" ]; then
  CH=$(gcloud beta monitoring channels create --display-name="ParkDodo 網站監測 $EMAIL" --type=email \
        --channel-labels=email_address="$EMAIL" --format="value(name)")
  echo "  ✓ 已建立通知 Email：$EMAIL（Google 可能寄一封確認信，請點確認）"
else
  echo "  ✓ 通知 Email 已存在：$EMAIL"
fi

make_check() {   # $1 名稱  $2 路徑  $3 回應必須包含的文字（可空）
  local name="$1" path="$2" content="$3"
  local id
  id=$(gcloud monitoring uptime list-configs --filter="displayName=\"$name\"" --format="value(name)" | head -1)
  if [ -z "$id" ]; then
    local extra=()
    [ -n "$content" ] && extra=(--matcher-content="$content" --matcher-type=contains-string)
    gcloud monitoring uptime create "$name" --resource-type=uptime-url \
      --resource-labels=host=pay.parkdodo.tw,project_id="$PROJECT_ID" \
      --protocol=https --path="$path" --period=1 --timeout=10 "${extra[@]}" >/dev/null
    id=$(gcloud monitoring uptime list-configs --filter="displayName=\"$name\"" --format="value(name)" | head -1)
    echo "  ✓ 已建立檢查：$name（$path）"
  else
    echo "  ✓ 檢查已存在：$name"
  fi
  local check_id="${id##*/}"
  local policy="ParkDodo 打不開：$name"
  if gcloud alpha monitoring policies list --filter="displayName=\"$policy\"" --format="value(name)" | grep -q .; then
    echo "  ✓ 通知規則已存在：$policy"
    return
  fi
  cat > /tmp/uptime-policy.json <<JSON
{
  "displayName": "$policy",
  "combiner": "OR",
  "conditions": [{
    "displayName": "$name 連續 2 分鐘失敗",
    "conditionThreshold": {
      "filter": "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.label.check_id=\"$check_id\" AND resource.type=\"uptime_url\"",
      "aggregations": [{ "alignmentPeriod": "60s", "perSeriesAligner": "ALIGN_NEXT_OLDER", "crossSeriesReducer": "REDUCE_COUNT_FALSE", "groupByFields": ["resource.label.host"] }],
      "comparison": "COMPARISON_GT",
      "thresholdValue": 1,
      "duration": "120s",
      "trigger": { "count": 1 }
    }
  }],
  "documentation": { "content": "繳費頁或資料庫打不開。先看後台是否正常、最近是否剛部署（可在 Cloud Run 退回上一版）。", "mimeType": "text/markdown" },
  "notificationChannels": ["$CH"],
  "alertStrategy": { "autoClose": "1800s" }
}
JSON
  gcloud alpha monitoring policies create --policy-from-file=/tmp/uptime-policy.json >/dev/null
  echo "  ✓ 已建立通知規則：$policy"
}

make_check "繳費頁" "/pay" ""
make_check "網站與資料庫" "/api/pay/health" "ok"
echo "完成。之後繳費頁或資料庫連續 2 分鐘打不開，會寄信到 $EMAIL；恢復後也會寄「已恢復」。"
