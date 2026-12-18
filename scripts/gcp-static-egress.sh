#!/usr/bin/env bash
# 讓 Cloud Run 用「固定的對外 IP」連到 TapPay（TapPay 後台「後台 IP 限制」只接受登記過的 IP）。
# 做法：保留一個固定 IP → 建 VPC 子網路 → Cloud Router＋Cloud NAT（只用這個 IP）→ Cloud Run 對外流量全部走 VPC。
# 在 Google Cloud Shell 執行：
#   bash scripts/gcp-static-egress.sh parkdodo-prod-tw check    # 只讀取、不改東西：看目前狀態
#   bash scripts/gcp-static-egress.sh parkdodo-prod-tw apply    # 建立並套用（約 3–5 分鐘；套用時網站會換一次版本，不會中斷）
# 費用（約）：固定 IP＋NAT 每月約 US$5–10，依流量增減。
# 完成後畫面會印出固定 IP，填到 TapPay 後台「開發人員內容 › 系統設定 › 後台 IP 限制 › IPv4」：<IP>/32
set -euo pipefail

PROJECT_ID="${1:?請提供專案 ID，例如 parkdodo-prod-tw}"
MODE="${2:-check}"
REGION=asia-east1
SERVICE=parkdodo
NETWORK=parkdodo-vpc
SUBNET=parkdodo-run-egress
RANGE=10.8.0.0/26
IP_NAME=parkdodo-egress-ip
ROUTER=parkdodo-router
NAT=parkdodo-nat

gcloud config set project "$PROJECT_ID" >/dev/null 2>&1
exists() { "$@" >/dev/null 2>&1; }

if [ "$MODE" = "check" ]; then
  echo "== 目前狀態（只讀取） =="
  echo -n "固定 IP：";   gcloud compute addresses describe "$IP_NAME" --region "$REGION" --format='value(address)' 2>/dev/null || echo "（還沒建立）"
  echo -n "VPC：";       exists gcloud compute networks describe "$NETWORK" && echo "已建立" || echo "（還沒建立）"
  echo -n "子網路：";    exists gcloud compute networks subnets describe "$SUBNET" --region "$REGION" && echo "已建立" || echo "（還沒建立）"
  echo -n "NAT：";       exists gcloud compute routers nats describe "$NAT" --router "$ROUTER" --region "$REGION" && echo "已建立" || echo "（還沒建立）"
  echo -n "Cloud Run 對外流量："
  gcloud run services describe "$SERVICE" --region "$REGION" \
    --format='value(spec.template.metadata.annotations."run.googleapis.com/vpc-access-egress")' 2>/dev/null | grep -q all-traffic \
    && echo "全部走固定 IP" || echo "（還沒設定，目前是浮動 IP）"
  echo "要建立請執行：bash scripts/gcp-static-egress.sh $PROJECT_ID apply"
  exit 0
fi
[ "$MODE" = "apply" ] || { echo "第二個參數請用 check 或 apply"; exit 1; }

echo "== 1/5 開啟需要的服務 =="
gcloud services enable compute.googleapis.com >/dev/null

echo "== 2/5 固定 IP =="
exists gcloud compute addresses describe "$IP_NAME" --region "$REGION" || gcloud compute addresses create "$IP_NAME" --region "$REGION" --quiet
IP=$(gcloud compute addresses describe "$IP_NAME" --region "$REGION" --format='value(address)')
echo "  ✓ $IP"

echo "== 3/5 VPC 與子網路 =="
exists gcloud compute networks describe "$NETWORK" || gcloud compute networks create "$NETWORK" --subnet-mode custom --quiet
exists gcloud compute networks subnets describe "$SUBNET" --region "$REGION" || \
  gcloud compute networks subnets create "$SUBNET" --network "$NETWORK" --region "$REGION" --range "$RANGE" --quiet
echo "  ✓"

echo "== 4/5 Cloud Router＋NAT（只用固定 IP） =="
exists gcloud compute routers describe "$ROUTER" --region "$REGION" || gcloud compute routers create "$ROUTER" --network "$NETWORK" --region "$REGION" --quiet
if exists gcloud compute routers nats describe "$NAT" --router "$ROUTER" --region "$REGION"; then
  gcloud compute routers nats update "$NAT" --router "$ROUTER" --region "$REGION" --nat-external-ip-pool "$IP_NAME" --quiet
else
  gcloud compute routers nats create "$NAT" --router "$ROUTER" --region "$REGION" \
    --nat-custom-subnet-ip-ranges "$SUBNET" --nat-external-ip-pool "$IP_NAME" --quiet
fi
echo "  ✓"

echo "== 5/5 Cloud Run 對外流量改走 VPC（換一次版本） =="
gcloud run services update "$SERVICE" --region "$REGION" \
  --network "$NETWORK" --subnet "$SUBNET" --vpc-egress all-traffic --quiet
echo "  ✓"

cat <<EOF

完成。固定對外 IP：$IP
請到 TapPay 後台「開發人員內容 › 系統設定」，選目前使用的環境（Sandbox 或 Production，兩邊分開設定），
在「後台 IP 限制 › IPv4」新增：$IP/32   （IPv6 欄不用填）
之後「部署正式站」會沿用這個設定（gcloud run deploy 不會清掉沒指定的網路設定）；可隨時用 check 確認。
EOF
