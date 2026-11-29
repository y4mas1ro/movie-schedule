# 脆弱性チェックの構成図

どこに何を送り、何を受け取って、それを使って Issue や PR を作るのかをまとめる。個々の設定は [security.md](security.md) を参照。

## 全体図

仕組みは2つに分かれている。実線は今動いているもの、点線は設定したときだけ動くものを表す。

### 依存関係のチェック（Dependabot + Renovate）

```mermaid
flowchart TB
  MEND["Mend Renovate<br/>（Mend のサーバー）"]

  subgraph GH["GitHub"]
    REPO[("リポジトリ<br/>lockfile・renovate.json")]
    DEP["Dependency graph<br/>Dependabot alerts"]
    MAIL["通知メール"]
    PR["Pull Request<br/>依存の更新・脆弱性の修正"]
    DASH["Issue<br/>Dependency Dashboard"]
  end

  REPO -->|"push のたびに lockfile を解析"| DEP
  DEP -->|"脆弱性が見つかったら"| MAIL
  MEND -->|"① リポジトリ全体と<br/>Dependabot alerts を読む"| REPO
  MEND -->|"② 修正 PR（即時）<br/>更新 PR（毎週月曜）"| PR
  MEND -->|"② 予定の一覧を更新"| DASH
  PR -->|"③ CI を見て人がマージ"| REPO
```

### Zero Wire チェック（毎朝 8:00）

```mermaid
flowchart TB
  CF["Cloudflare Radar<br/>Zero Wire RSS"]
  OSV["OSV<br/>api.osv.dev（Google）"]
  CLAUDE["Claude<br/>Anthropic API または Bedrock"]

  subgraph GH["GitHub"]
    REPO[("リポジトリ<br/>lockfile・zero-wire-ack.json")]
    subgraph RUNNER["GitHub Actions ランナー"]
      FEED["① RSS を保存"]
      INV["② 棚卸し<br/>lockfile から名前と版"]
      FACTS["③ 機械判定<br/>影響あり / 要確認 / 該当なし"]
      DECIDE["⑤ Issue を作るか判定"]
    end
    ISSUE["Issue<br/>zero-wire ラベル"]
  end

  CF -->|"記事を受け取る<br/>（こちらからはリクエストだけ）"| FEED
  REPO --> INV
  INV -->|"全パッケージの名前と版を送る"| OSV
  OSV -->|"その版が影響を受ける脆弱性"| FACTS
  FEED --> FACTS
  INV --> FACTS
  FACTS -.->|"④ 要確認の記事・棚卸しを送る<br/>（secret を登録したときだけ）"| CLAUDE
  CLAUDE -.->|"report.md"| DECIDE
  FACTS --> DECIDE
  DECIDE -->|"対応が必要なら作成・追記"| ISSUE
```

## Zero Wire check の1回の流れ

```mermaid
sequenceDiagram
  autonumber
  participant R as GitHub Actions ランナー
  participant CF as Cloudflare Radar
  participant OSV as OSV (api.osv.dev)
  participant C as Claude（任意）
  participant GH as GitHub Issues

  R->>CF: RSS をリクエスト（GET のみ）
  CF-->>R: Zero Wire の記事（タイトル・本文・CVE ID）
  Note over R: lockfile・versions.tf・ワークフローから棚卸し
  R->>OSV: 全パッケージの名前と版
  OSV-->>R: その版が影響を受ける脆弱性（ID・修正版）
  Note over R: 記事の CVE と照合して分類。確認記録（ack）を適用
  opt 要確認があり、secret を登録している
    R->>C: 要確認の記事本文・棚卸し・照合結果
    C-->>R: report.md（STATUS と判定理由）
  end
  Note over R: 影響あり・未修正・照合失敗・要確認の残りがあれば ACTION_REQUIRED
  opt ACTION_REQUIRED
    R->>GH: Issue を作成（開いていれば追記。同じ内容なら何もしない）
  end
```

## 何をどこに送っているか

| 送り先 | 送るもの | 受け取るもの | いつ | 使い道 |
|---|---|---|---|---|
| Cloudflare Radar（radar.cloudflare.com） | RSS のリクエストだけ（ランナーの IP アドレスと User-Agent） | Zero Wire の記事 | 毎朝 | 注目すべき重大な脆弱性を知る |
| OSV（api.osv.dev、Google が運営） | lockfile にある全パッケージの名前と版 | その版が影響を受ける脆弱性の ID・概要・修正版 | 毎朝 | 版の照合（機械判定） |
| Claude（Anthropic API または Bedrock） | 要確認の記事本文、棚卸し、照合結果 | report.md（判定と理由） | 要確認があり、secret を登録したときだけ。今は未登録なので送っていない | 要確認の要否の判断 |
| Claude Code（担当者のアカウント。ローカルまたはルーティン） | Issue の内容、lockfile の版 | Issue へのコメント（日本語の要約と判定）、確認記録の PR | 担当者が実行したとき（スキル `zero-wire-triage`） | 要確認の要否の判断（Actions に secret を置かない運用） |
| Mend Renovate | （Mend 側がリポジトリを読みに来る）リポジトリ全体、Dependabot alerts | — | Renovate の実行のたび | 依存の更新・脆弱性の修正 PR、Dependency Dashboard |
| GitHub（Dependabot） | （GitHub 内）依存グラフ | — | push のたび | 脆弱性のアラートと通知メール |

どこにも送っていないもの: ソースコードの中身（Mend と GitHub を除く）、secret、本番環境の情報。

## 業務で使うときの検討事項

公開パッケージだけを使う個人リポジトリでは、パッケージの名前と版が外に出ても実害はほぼない。業務では次の点を検討する。

- **OSV に送る名前と版**: 社内パッケージの名前や、どの版を使っているか自体が攻撃の手がかりになりうる。OSV のデータベースを丸ごとダウンロードしてランナーの中で照合する方式（公式の [osv-scanner](https://github.com/google/osv-scanner) のオフラインモード）にすれば、外へ出るのはデータベースのダウンロードだけになる
- **Claude**: Actions に secret を置かず、担当者の Claude Code でスキル `zero-wire-triage` を動かす運用にできる（[security.md の案0](security.md#案0-claude-code-で-issue-を確認するスキル-zero-wire-triage)）。または Bedrock を使えば、データは自社の AWS アカウントの中で処理される（[security.md の案1](security.md#案1-amazon-bedrock業務向け)）
- **Mend Renovate**: Mend のサーバーがリポジトリを読む。避けたい場合は、Renovate を GitHub Actions 上で自分で動かす（セルフホスト。`renovatebot/github-action`）
- **Zero Wire**: こちらから送るのは RSS のリクエストだけなので、追加の対策は不要
