#!/usr/bin/env bash
# 在 Google Cloud Shell 對正式資料庫執行一個 SQL 檔（經 Cloud SQL Auth Proxy，連線密碼從 Secret Manager 讀、不顯示）。
#   bash scripts/prod-sql.sh scripts/sql/<檔名>.sql
# 正式資料庫每天自動備份、可還原到任一時間點（PITR）。會改資料的 SQL 檔要先跑對應的「只查詢」檔確認。
set -euo pipefail
FILE="${1:?用法：bash scripts/prod-sql.sh <SQL 檔>}"
PROJECT_ID="${PROJECT_ID:-parkdodo-prod-tw}"
CONN="${PROJECT_ID}:asia-east1:parkdodo-prod-db"
[ -f "$FILE" ] || { echo "找不到 $FILE"; exit 1; }
gcloud config set project "$PROJECT_ID" >/dev/null 2>&1
PROXY="$(command -v cloud-sql-proxy || true)"
if [ -z "$PROXY" ]; then
  curl -sSLo /tmp/cloud-sql-proxy https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.linux.amd64
  chmod +x /tmp/cloud-sql-proxy; PROXY=/tmp/cloud-sql-proxy
fi
"$PROXY" --port 5439 "$CONN" >/tmp/cloud-sql-proxy.log 2>&1 &
PID=$!; trap 'kill $PID 2>/dev/null || true' EXIT
for i in $(seq 1 20); do (echo > /dev/tcp/127.0.0.1/5439) 2>/dev/null && break; sleep 1; done
URL="$(gcloud secrets versions access latest --secret database-migrate-url | sed 's#127.0.0.1:5432#127.0.0.1:5439#')"
psql "$URL" -v ON_ERROR_STOP=1 -X -P pager=off -f "$FILE"
