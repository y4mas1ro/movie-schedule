#!/bin/sh
# 既に Cloudflare にある D1 と 2 つの Worker を Terraform の state に取り込む（初回だけ実行）
#   export CLOUDFLARE_API_TOKEN=...   # Workers Scripts:Edit と D1:Edit 権限
#   export TF_VAR_account_id=...      # または terraform.tfvars に account_id を書く
#   sh import.sh
set -e
cd "$(dirname "$0")"

account_id="${TF_VAR_account_id:-$(sed -n 's/^account_id *= *"\(.*\)"/\1/p' terraform.tfvars 2>/dev/null)}"
if [ -z "$account_id" ] || [ -z "$CLOUDFLARE_API_TOKEN" ]; then
  echo "CLOUDFLARE_API_TOKEN と account_id（TF_VAR_account_id か terraform.tfvars）を設定してください" >&2
  exit 1
fi

# wrangler 設定に書いてある既存の D1 の ID
d1_id="$(sed -n 's/^database_id *= *"\(.*\)"/\1/p' ../api/wrangler.toml)"

# Worker の import には名前ではなく Worker の ID が要るので API で引く
worker_id() {
  curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$account_id/workers/workers?per_page=100" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const w=JSON.parse(s).result.find(x=>x.name===process.argv[1]);if(!w){console.error("Worker が見つかりません: "+process.argv[1]);process.exit(1)}console.log(w.id)})' "$1"
}

terraform init -input=false
terraform import cloudflare_d1_database.main "$account_id/$d1_id"
terraform import cloudflare_worker.api "$account_id/$(worker_id movie-schedule-api)"
terraform import cloudflare_worker.front "$account_id/$(worker_id movie-schedule-front)"

echo "取り込み完了。terraform plan で差分が無い（または意図した差分だけ）ことを確認してください"
