# infra（Terraform）

Cloudflare のリソースのうち **作成・設定** を Terraform（公式 Cloudflare プロバイダー v5）で管理する。
**デプロイ（コード・vars・バインディング・secret・D1 マイグレーション）は今まで通り wrangler** が行う。

| リソース | Terraform | wrangler |
|---|---|---|
| D1 `movie-schedule` | 作成 | マイグレーション適用 |
| Worker `movie-schedule-api` | 作成・workers.dev 公開・Workers Logs | コード・vars・D1 バインディング・`API_KEY` secret |
| Worker `movie-schedule-front` | 作成・workers.dev 公開 | 静的アセットのデプロイ |

Workers Builds（GitHub 連携、Build command、Enable Preview Builds など）の設定はここでは管理しない。ダッシュボードで設定する（ルートの README 参照）。

## 準備
- Terraform 1.6 以上
- API トークン（My Profile → API Tokens）: **Account / Workers Scripts: Edit** と **Account / D1: Edit**
```sh
cd infra
export CLOUDFLARE_API_TOKEN=...
cp terraform.tfvars.example terraform.tfvars   # account_id を記入
terraform init
```

## 既存リソースを取り込む（今の本番環境はこちら・初回だけ）
D1 と 2 つの Worker はダッシュボード／wrangler で作成済みなので、作り直さずに state へ取り込む。
```sh
sh import.sh
terraform plan    # 差分が無いことを確認
```
`import.sh` は `api/wrangler.toml` の `database_id` と、API で引いた Worker の ID を使って `terraform import` する。
手動でやる場合:
```sh
terraform import cloudflare_d1_database.main '<account_id>/<database_id>'
terraform import cloudflare_worker.api   '<account_id>/<worker_id>'
terraform import cloudflare_worker.front '<account_id>/<worker_id>'
```
`plan` で差分が出たら、`main.tf` をダッシュボード側の実際の値に合わせてから `apply` する。

## 新しい環境を一から作る場合
```sh
terraform apply
terraform output d1_database_id   # この値を api/wrangler.toml の database_id に書く
```
その後、ルートの README の手順で Workers Builds を接続し、`npx wrangler secret put API_KEY` を設定する。

## 注意
- state（`terraform.tfstate`）はローカルに置き、コミットしない。アカウント ID などが入る。消すと import からやり直しになるので保管しておく
- D1 は `prevent_destroy` 付き。`terraform destroy` しても消えない（消すとデータが全部失われる）
- Worker 名・D1 名を変えるときは `variables.tf` と wrangler 設定の両方を変える
- `api/wrangler.toml` の `[observability]` と `main.tf` の `observability` は同じ値にする（ずれるとデプロイと apply で取り合いになる）
