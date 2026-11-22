---
name: issue-to-pr
description: GitHub Issue の内容を取得して実装し、レビュー用エージェント(code-reviewer)でレビュー→指摘修正を問題がなくなるまで繰り返し、最後にPRを出す。「Issue #N をやって」「issueを実装してPR」などで使う。
---

# issue-to-pr

Issue 1件を、実装 → レビュー → 修正 のループで仕上げて PR にする。
引数: Issue 番号（例 `12`）。省略時は `ai-ready` ラベルの付いた open Issue のうち最も古いもの。

## 0. 準備
- リポジトリは `y4mas1ro/movie-schedule`。`CLAUDE.md` のルールに必ず従う
- Issue の取得は `gh issue view <N> --json number,title,body,labels,comments`、使えなければ GitHub MCP の `issue_read`
- 次の場合は実装せず、Issue にその理由と質問をコメントして終了する
  - 完了条件が書かれていない／曖昧で、どちらとも取れる
  - 本番デプロイ・リモートD1操作・secret 変更が必須な内容
- すでにこの Issue 用の open PR がある場合は新しく作らず、そのブランチで続きをやる

## 1. ブランチ作成
```sh
git fetch origin main
git checkout -B issue-<N>-<英語の短い説明> origin/main
```

## 2. 実装
- Issue の「完了条件」をチェックリストとして扱い、すべて満たすように実装する。範囲外の改修はしない
- ロジックは `api/src/model.rs` に寄せてユニットテストを書く。スキーマ変更は `cd api && npm run db:new -- <説明>` で `api/migrations/` に日時 ID 付きファイルを追加
- 実装後、自分で確認コマンドを通す
  - `cd api && cargo test && cargo clippy --target wasm32-unknown-unknown -- -D warnings`
  - `cd web && npm ci && npm run check && npm run build`
- 区切りの良い単位でコミットする（メッセージは英語、Issue 番号を含める。例 `Add memo API (#12)`）

## 3. レビュー（code-reviewer エージェントに切り替え）
Agent ツールで `subagent_type: "code-reviewer"` を起動し、以下を渡す:
- Issue 番号・タイトル・本文全文
- ベースブランチ `main`
- 2巡目以降は、前回の findings と、それぞれにどう対応したか（直した／直さなかった理由）

レビュアーは JSON（`verdict` / `acceptance` / `checks` / `findings`）を返す。

## 4. 修正ループ
- `verdict` が `request_changes` なら、`blocker` と `major` をすべて直す（`minor` は妥当なものだけ直す）
- 指摘が誤りだと判断した場合は直さず、理由を次のレビューに渡す
- 修正したら確認コマンドを再実行し、コミットして **3 に戻る**
- `approve` になったら 5 へ
- **最大3巡**。3巡しても `approve` にならなければ、残った指摘を PR 本文の「未解決の指摘」に書いた上で **Draft PR** にする

## 5. PR 作成
```sh
git push -u origin issue-<N>-<説明>
```
`.github/pull_request_template.md` に沿って PR を作る（`gh pr create` または GitHub MCP `create_pull_request`）。
- タイトル: Issue タイトルから `[機能]` 等の接頭辞を除いたもの
- 本文: `Closes #<N>`、変更内容、確認したこと、デプロイ時の注意
- 本文の最後に「レビュー経過」として、巡回数と各巡の主な指摘・対応を箇条書きで残す
- 作成後、Issue に PR のリンクをコメントする

## 6. 報告
PR の URL、レビュー巡回数、未解決の指摘（あれば）、デプロイ時に人間がやること（secret 追加など。マイグレーションはマージ時に自動適用）を短く報告する。
マージ・デプロイはしない。
