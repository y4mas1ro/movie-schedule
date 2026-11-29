# CLAUDE.md

個人用の映画スケジュール管理アプリ。上映中と3ヶ月以内に公開予定の映画をサムネイル付きで一覧表示し、
気になる作品のチェックや感想メモを付ける。高機能は目指さない。

## 構成
- `api/` … Rust (workers-rs, Wasm) on Cloudflare Workers + D1
  - `src/model.rs` … 型・バリデーション・SQL組み立て。Worker非依存なのでロジックはここに置き、ここでユニットテストする
  - `src/auth.rs` … 管理画面ログイン（パスコード照合・セッショントークン・試行制限）。これも Worker 非依存でユニットテストする
  - `src/lib.rs` … ルーティングとD1アクセスだけ
  - `migrations/` … D1マイグレーション。**既存ファイルは編集せず、必ず新しいファイルを `cd api && npm run db:new -- <説明>` で追加する**（ファイル名は UTC 日時の ID 付き `YYYYMMDDHHMMSS_説明.sql`）。main へのマージ時のデプロイで未適用分だけ ID 順に自動適用される（適用済みは D1 の `d1_migrations` テーブルで管理）
  - `wrangler d1 migrations create` は4桁連番を振るので使わない
- `infra/` … Terraform（公式 Cloudflare プロバイダー）で D1・Worker の作成と設定を管理。コード・vars・バインディング・secret のデプロイは wrangler のまま
- `web/` … Astro (静的出力) + Svelte 5 コンポーネント。Cloudflare Pages にデプロイ
- データ投入は Claude Code のスケジューラが `POST /api/movies` を叩く（手順は `docs/scheduler.md`）
- 依存の更新と脆弱性の修正 PR は Renovate（`renovate.json`、Dependabot alerts を読む）が作る（`docs/security.md`）
- Zero Wire（Cloudflare Radar の脆弱性ブリーフィング）の影響チェックは `.github/workflows/zero-wire-check.yml` が毎朝実行し、ロジックは `scripts/zero-wire/lib.mjs`（`node --test scripts/zero-wire/*.test.mjs` でテスト）
- Zero Wire の Issue の一次確認（日本語の要約・判定・確認記録の PR）は `.claude/skills/zero-wire-triage` で行う
- Issue からの実装は `.claude/skills/issue-to-pr`（実装→`code-reviewer` エージェントでレビュー→修正を繰り返し→PR）で行う

## Issue から作業するときのルール
1. Issue の「完了条件」をすべて満たすことをゴールにする。範囲外の改修はしない（必要なら PR 本文で提案）
2. ブランチ名は `issue-<番号>-<短い説明>`、PR 本文に `Closes #<番号>` を書き、PR テンプレートに沿う
3. PR を出す前に必ず通す:
   - `cd api && cargo test && cargo clippy --target wasm32-unknown-unknown -- -D warnings`
   - `cd web && npm run check && npm run build`
4. 本番デプロイ (`wrangler deploy`)、`terraform apply` / `terraform import`、リモートD1へのマイグレーション手動適用、secret の変更はしない。マイグレーションはマージ時に自動適用されるので、追加した場合は PR の「デプロイ時の注意」にその旨を書く
5. 依存パッケージを追加するときはバージョンを固定する

## 仕様メモ
- 「今日」は JST で判定する
- 表示対象: `release_date <= 今日+UPCOMING_WINDOW_DAYS` かつ 上映終了していないもの
- 上映終了日 = `end_date`、無ければ `release_date + DEFAULT_RUN_DAYS`
- 一覧APIで期限切れを除外しているので、定期的な非表示処理（Cron Trigger）は後回し
- 登録APIは `(source, external_id)` で upsert。認証は `Authorization: Bearer <API_KEY>`
- カテゴリーは `categories` テーブル（slug は固定キー、name・sort_order は将来管理画面で変更する想定）。作品は `movies.category_id`（NULL=未分類）。upsert は既存のカテゴリーを上書きしない
- 管理画面はパスコードでログイン（`POST /api/login`、secret `ADMIN_PASSCODE_HASH`、トークンは14日有効で localStorage に保存）。失敗回数で締め出す
- チェック・感想メモは `PUT /api/movies/:id/note`（ログインのトークン or APIキー）。`POST /api/movies` は APIキーのみ。作品の削除・編集は未実装

## ローカル開発
```sh
# API
cd api && npm install
echo 'API_KEY=dev-secret' > .dev.vars
npm run --silent passcode:hash | sed 's/^/ADMIN_PASSCODE_HASH=/' >> .dev.vars   # 管理画面のパスコード
npm run db:migrate:local
npm run dev            # http://localhost:8787

# フロント
cd web && npm install
npm run dev            # http://localhost:4321 (PUBLIC_API_BASE で API の URL を変更可)
```
