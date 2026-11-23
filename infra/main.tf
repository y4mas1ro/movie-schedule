# リソースの「入れ物」だけを Terraform で管理する。
# Worker のコード・vars・バインディング・secret は今まで通り wrangler（Workers Builds）がデプロイする。

resource "cloudflare_d1_database" "main" {
  account_id = var.account_id
  name       = var.d1_database_name

  lifecycle {
    # D1 は作り直すとデータが全部消える
    prevent_destroy = true
    # 作成時にしか決められない項目。既存 DB を import したときに作り直しが計画されないよう無視する
    ignore_changes = [primary_location_hint, jurisdiction]
  }
}

resource "cloudflare_worker" "api" {
  account_id = var.account_id
  name       = var.api_worker_name

  # api/wrangler.toml の [observability] と同じ値にする（違うとデプロイのたびに差分が出る）
  observability = {
    enabled = true
  }

  # *.workers.dev で公開する（wrangler の workers_dev の既定と同じ）
  subdomain = {
    enabled = true
  }
}

resource "cloudflare_worker" "front" {
  account_id = var.account_id
  name       = var.front_worker_name

  subdomain = {
    enabled = true
  }
}
