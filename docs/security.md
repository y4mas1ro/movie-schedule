# 脆弱性チェック

依存関係のチェック（Dependabot + Renovate）と、Zero Wire チェックの2つで構成する。

# 依存関係のチェック

Dependabot で脆弱性を検知し、Renovate がそれを読んで修正の PR を作る。設定は `renovate.json`。

## 役割

| 仕組み | やること |
|---|---|
| Dependabot alerts（GitHub の設定） | 依存に既知の脆弱性があるとアラートを出す。PR は作らない |
| Renovate（`renovate.json`） | Dependabot alerts と OSV を読み、脆弱性の修正 PR をすぐ作る（`security` ラベル）。通常の更新は毎週月曜 9時（JST）まででまとめて PR にする |

Dependabot alerts は public / private どちらのリポジトリでも無料。
Dependabot の PR 作成（security updates / version updates）は Renovate と PR が重複するので **使わない**（`.github/dependabot.yml` も置かない）。

## 対象

- `api/Cargo.toml`（cargo）
- `api/package.json`, `web/package.json`（npm）
- `infra/versions.tf`（Terraform の Cloudflare プロバイダー）
- `.github/workflows/*.yml`（GitHub Actions。コミット SHA で固定し、Renovate が更新する）

## 主な設定

- `rangeStrategy: pin` … CLAUDE.md の「依存はバージョン固定」に合わせて、範囲指定を固定バージョンにする
- グループ … astro と svelte、wrangler、Rust crate、GitHub Actions、Terraform をそれぞれ1つの PR にまとめる。メジャー更新は個別の PR
- `lockFileMaintenance` … 毎月1日に lockfile を更新する
- 同時に開く PR は 5 件まで
- 自動マージはしない。CI が通ったら内容を見てマージする

## 初回のセットアップ（ユーザー作業）

1. リポジトリの Settings → Code security（Advanced Security）で **Dependency graph** と **Dependabot alerts** を有効にする。**Dependabot security updates** はオフのままにする
2. [Renovate GitHub App](https://github.com/apps/renovate) をこのリポジトリにインストールする（無料）
3. Renovate が「Dependency Dashboard」Issue を作るので、cargo / npm / terraform / github-actions が検出されていることを確認する

`renovate.json` を編集したときは、次でチェックできる。

```sh
npx --package renovate -- renovate-config-validator --strict renovate.json
```

# Zero Wire チェック（`.github/workflows/zero-wire-check.yml`）

Cloudflare Radar の [Zero Wire](https://radar.cloudflare.com/security/zero-wire) は、インターネットに公開されているソフトウェアの重大な脆弱性に絞ったブリーフィング。
これがこのリポジトリで使っているものに影響するかを、毎朝 8:00（JST）に GitHub Actions で確認する。
参考: [Zero Wire を GitHub Actions で毎朝チェックする（Zenn）](https://zenn.dev/tomipetit/articles/zero-wire-github-actions)

Renovate は「新しい版が出た依存」を PR にするのに対し、こちらは「今日注目すべき重大な脆弱性が、使っているものに当たるか」を見る。

## 流れ

1. **RSS 取得**: `https://radar.cloudflare.com/security/zero-wire/rss` を保存する。取れなくてもジョブは落とさず警告だけ出す（Issue にはならないので、ときどき Actions の実行結果のサマリーを見て警告が続いていないか確認する）
2. **棚卸し**（`scripts/zero-wire/collect-inventory.mjs`）: サーバーは無いので、`Cargo.lock`・`package-lock.json`・`infra/versions.tf`・ワークフロー・wrangler 設定から、使っているものと版を `inventory/` に書き出す
3. **機械判定**（`scripts/zero-wire/check-facts.mjs`）: lockfile の全パッケージを [OSV](https://osv.dev) に問い合わせ、影響を受ける版の脆弱性を集める。版の比較は OSV に任せる。そのうえで RSS の各記事を分類する
   - **影響あり**: 記事の CVE / GHSA が、OSV で「使っている版が影響を受ける」と出たものに含まれる
   - **要確認**: ID は一致しないが、記事のタイトル・タグ・概要に、使っているコンポーネントや直接依存の名前が出てくる
   - **該当なし**: どちらでもない
4. **Claude 評価**（`anthropics/claude-code-action`、プロンプトは `.github/zero-wire-prompt.md`）: 「要確認」があるときだけ動き、記事の影響条件と棚卸しを見比べて `report.md` を書く
5. **Issue**: 対応が必要なら `zero-wire` ラベルの Issue を作る。開いている Issue があればコメントで追記し、前回と同じ内容ならコメントしない

## Issue を作る条件

次のどれかに当てはまると Issue を作る（判断は `scripts/zero-wire/lib.mjs` の `decide`）。

- 機械判定で「影響あり」の記事がある、または OSV で未修正の脆弱性がある（Claude の判定に関係なく作る）
- OSV に問い合わせできなかった（版の照合ができていないため）
- 「要確認」が残っていて、Claude が `STATUS: OK` と答えなかった。Claude が動かなかった・`report.md` の1行目が `STATUS: OK` / `STATUS: ACTION_REQUIRED` 以外だった場合も作る

## 安全策

- Claude に Bash は渡さない。Read は（`/proc`・ホーム・`/etc`・`.git`・ランナーの一時ディレクトリは明示的に禁止したうえで） `inventory/`・`facts/`・`zero-wire/items/`・プロンプトだけ、Write は `report.md` だけ、WebFetch は radar.cloudflare.com と osv.dev だけに絞る（Glob / Grep / Edit も使わせない）
- `report.md` にトークンらしい文字列があれば Issue やサマリーに載せず、Issue の理由に書く。Issue に載せる外部の文字列は `@` メンションと HTML タグを無効にする
- RSS や取得したページは信頼できないデータとして扱い、書かれた指示に従わないようにプロンプトで指示している
- Claude の実行後に、追跡しているファイルを `git checkout` で戻し、機械判定の結果も退避しておいたものに戻す。判定に使うのは `report.md` だけ
- Claude に修正コマンドを作らせたり、棚卸しの対象を自動で増やさせたりしない
- 外部アクションは Renovate（`helpers:pinGitHubActionDigests`）がコミット SHA で固定する。このワークフローの `anthropics/claude-code-action@v1` も、マージ後の Renovate の PR で SHA 固定になる

## 「要確認」を打ち消す（`.github/zero-wire-ack.json`）

確認して問題なかった「要確認」は、確認記録を書くと次回から「確認済み」になる。

```json
{
  "acks": [
    {
      "guid": "svelte-xss@2026-11-20",
      "versions": ["svelte@5.59.1"],
      "until": "2027-01-31",
      "reason": "SSR を使っていないので該当しない"
    }
  ]
}
```

- Issue の機械判定の結果で「要確認」の記事に「確認記録に書く値」が出るので、`guid` と `versions` はそれをコピーし、`until` と `reason` を足す
- `versions` は記事に一致したものの今の版。版が変わると自動で「要確認」に戻る。値は「名前が一致したもの」から次のように決まる（確認記録が無効なときは、正しい値が警告に出る）
  - パッケージ（svelte, vite など）: `svelte@5.59.1`
  - GitHub Actions: ワークフローで使っている各アクション（`action actions/checkout@v4` など）
  - Cloudflare Workers / D1: `Cloudflare Workers@compatibility_date 2026-11-01`
  - 棚卸しに版が無いもの: `名前@-`（版の変化は見られないので、期限だけで管理する）
- `until` は今日から90日以内。期限が切れると「要確認」に戻る
- 「影響あり」と OSV の未修正の脆弱性は打ち消せない。依存を更新して解消する

## セットアップ（ユーザー作業）

1. リポジトリの Settings → Secrets and variables → Actions に、`CLAUDE_CODE_OAUTH_TOKEN`（`claude setup-token` で発行。個人のサブスク向け）か `ANTHROPIC_API_KEY` を登録する。登録しなくても機械判定だけで動き、「要確認」があれば Issue になる
2. Actions タブの「Zero Wire check」から **Run workflow** で手動実行して、サマリーに結果が出ることを確認する

ローカルでは次でテストできる。

```sh
node --test scripts/zero-wire/*.test.mjs
```
