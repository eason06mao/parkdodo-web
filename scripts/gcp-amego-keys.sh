#!/usr/bin/env bash
# 把兩站的光貿 App Key 存進 Google Secret Manager（amego-keys），並讓 Cloud Run 讀得到。
# 在 Google Cloud Shell 執行：bash scripts/gcp-amego-keys.sh parkdodo-prod-tw
# App Key 在光貿後台「公司資訊 › API 資訊 › App Key」（每站一組）。用鍵盤輸入，畫面不顯示；請勿貼到聊天或 GitHub。
# 完成後到 GitHub Variables 設 PROD_AMEGO_SECRETS=on，再「部署正式站」。
set -euo pipefail
PROJECT_ID="${1:?請提供專案 ID，例如 parkdodo-prod-tw}"
RUN_SA="parkdodo-run@${PROJECT_ID}.iam.gserviceaccount.com"
gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable secretmanager.googleapis.com >/dev/null

read_key() {  # $1 站名 $2 統編
  local k; read -rsp "$1（統編 $2）App Key（沒有就直接按 Enter 略過）：" k; echo
  echo -n "$k" | tr -d '[:space:]'
}
NT=$(read_key "南屯" 61079159)
SL=$(read_key "沙鹿" 61082892)
[ -n "$NT$SL" ] || { echo "兩站都沒輸入，結束"; exit 1; }
JSON=$(python3 -c 'import json,sys; d={k:v for k,v in (("61079159",sys.argv[1]),("61082892",sys.argv[2])) if v}; print(json.dumps(d))' "$NT" "$SL")
unset NT SL
if gcloud secrets describe amego-keys >/dev/null 2>&1; then
  printf '%s' "$JSON" | gcloud secrets versions add amego-keys --data-file=- >/dev/null
else
  printf '%s' "$JSON" | gcloud secrets create amego-keys --replication-policy=automatic --data-file=- >/dev/null
fi
echo "已存入：$(python3 -c 'import json,sys; print("、".join(json.loads(sys.argv[1]).keys()))' "$JSON")"
unset JSON
gcloud secrets add-iam-policy-binding amego-keys --member "serviceAccount:$RUN_SA" --role roles/secretmanager.secretAccessor --quiet >/dev/null
echo "  ✓ amego-keys"
echo "接著到 GitHub Variables 設 PROD_AMEGO_SECRETS=on，再部署正式站。"
