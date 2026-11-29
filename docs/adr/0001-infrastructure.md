# 0001. インフラ: Cloudflare Workers + D1 を無料枠で使い、作成は Terraform・デプロイは wrangler

- ステータス: 採用
- 決定日: 2026-11-22（Terraform の導入は 2026-11-23）

## 背景

- 個人用の映画スケジュール管理アプリで、デプロイ先は Cloudflare と決めていた。高機能は目指さず、無料枠に収めたい
- 必要なのは「一覧と詳細を表示するフロント」「登録・一覧の API」「数百件の映画データを置く DB」だけ
- 上映が終わった作品は表示しない必要がある。当初は Cron Trigger で定期的に非表示にする計画だった
- AWS の Terraform のように、Cloudflare のリソースもコードで管理したいという要望があった（2026-11-23）

## 決定

1. **実行基盤**: API は Cloudflare Workers、DB は D1（SQLite）。フロントは Workers の静的アセットとして配信する（`web/wrangler.jsonc` の `assets`）。Worker は `movie-schedule-api` と `movie-schedule-front` の2つ
2. **デプロイ**: Cloudflare の GitHub 連携（Workers Builds）で、main へのマージ時に本番へデプロイする。モノレポなので Worker ごとに Root directory（`api` / `web`）を指定する
3. **PR のプレビュービルドは使わない**: Workers Builds のプレビューは wrangler 設定の無い場所で実行されて失敗し続けたため、ダッシュボードで本番以外のブランチのビルドをオフにする（#10）
4. **D1 のマイグレーション**: ファイル名は UTC 日時の ID（`YYYYMMDDHHMMSS_説明.sql`、`npm run db:new`）。デプロイ時（`npm run deploy`）に未適用分だけを自動で適用する。既存のマイグレーションは編集しない
5. **上映終了の非表示は Cron Trigger を使わない**: 一覧 API が「今日（JST）」を基準に期限切れを除外する。上映終了日は `end_date`、無ければ `release_date + DEFAULT_RUN_DAYS`（90日）。Cron Trigger は後回し
6. **IaC の分担**: Terraform（公式 Cloudflare プロバイダー v5、`infra/`）は D1 と Worker の「入れ物」の作成と設定（workers.dev 公開、Workers Logs）だけを管理する。コード・vars・バインディング・secret・マイグレーションは今までどおり wrangler が行う
7. **Terraform の実行は手動**: CI では `fmt` と `validate` だけを行い、`terraform apply` / `import` は人が手元で実行する。state はローカルに置き、コミットしない。D1 には `prevent_destroy` を付ける
8. **ログ**: API の Worker で Workers Logs（`[observability]`）を有効にする

## 検討した選択肢

- **Cloudflare Pages でフロントを配信する**: 当初の計画（CLAUDE.md・README の記載も Pages）。実際は Workers Builds で2つの Worker を作る形に統一し、フロントは Workers の静的アセットで配信している
- **Cron Trigger で定期的に非表示にする**: 作品が日単位で次々に終わるわけではなく、API のフィルタで十分なので後回しにした。ユーザーも「週1でも十分、後々の機能でよい」と判断した
- **Terraform でデプロイまで管理する**: Worker のコードとバインディングは wrangler 設定でコード管理されており、両方で持つと取り合いになるため、作成と設定だけに絞った
- **マージ時に Actions で `terraform apply` する**: Cloudflare の API トークンを GitHub に置く必要があり、個人利用では手動で十分なので見送った
- **マイグレーションの4桁連番（`wrangler d1 migrations create` の既定）**: 並行して作業するスレッドで番号がぶつかるため、日時 ID にした

## 結果

- 良くなること
  - 無料枠の範囲で、フロント・API・DB が1つのアカウントにまとまる
  - main にマージするだけで本番に出て、マイグレーションも自動で当たる
  - D1 と Worker を作り直すときに、Terraform のコードから再現できる
- 引き受けること
  - Workers 無料枠の CPU 時間（1リクエスト 10ms）の制約を受ける（[0002](0002-backend-stack.md)、[0004](0004-security.md) のハッシュ方式に影響）
  - PR ごとのプレビュー環境は無い。確認はローカルの `wrangler dev` / `astro dev` で行う
  - Terraform の state を手元で保管する必要がある。消すと `import.sh` からやり直しになる
  - `api/wrangler.toml` の `[observability]` と `infra/main.tf` の `observability` を同じ値に保つ必要がある
  - Workers Builds の設定（Root directory、Build command、ブランチ制御）は Terraform の管理外で、ダッシュボードで設定する

## 関連

- [README の「デプロイ」](../../README.md#デプロイcloudflare-の-github-連携--workers-builds)、[infra/README.md](../../infra/README.md)
- PR #1（土台）、#5〜#9（デプロイ設定）、#11（マイグレーションの自動適用）、#13（Terraform）、Issue #10（プレビュービルド）
