# ADR（Architecture Decision Records）

このリポジトリで行った設計上の判断と、その理由を残す。仕様や手順の詳細は各 docs（[README](../../README.md)、[security.md](../security.md) など）にあり、ADR は「なぜそうしたか」と「何を捨てたか」を書く。

| # | タイトル | ステータス | 決定日 |
|---|---|---|---|
| [0001](0001-infrastructure.md) | インフラ: Cloudflare Workers + D1 を無料枠で使い、作成は Terraform・デプロイは wrangler | 採用 | 2026-11-22（Terraform は 11-23） |
| [0002](0002-backend-stack.md) | バックエンド: Go ではなく Rust（workers-rs / Wasm）で書く | 採用 | 2026-11-22 |
| [0003](0003-frontend-stack.md) | フロントエンド: Astro の静的出力 + Svelte 5 のコンポーネント | 採用 | 2026-11-22 |
| [0004](0004-security.md) | セキュリティ: 管理画面の認証、依存の脆弱性検知、外部送信と鍵の扱い | 採用（一部は業務向けの提案） | 2026-11-23 / 11-29 |
| [0005](0005-workflow.md) | ワークフロー: CI、依存更新、Zero Wire の日次チェック、日次登録、Issue からの実装 | 採用 | 2026-11-22〜11-29 |

## 書き方

- ファイル名は `NNNN-短い説明.md`。番号は増やすだけで振り直さない
- 判断を変えるときは、既存の ADR を書き換えずに新しい ADR を追加し、古い方のステータスを「#NNNN で置き換え」にする
- 各 ADR は次の見出しで書く

```markdown
# NNNN. タイトル

- ステータス: 提案 / 採用 / 廃止 / #NNNN で置き換え
- 決定日: YYYY-MM-DD

## 背景
## 決定
## 検討した選択肢
## 結果（良くなること・引き受けること）
## 関連
```
