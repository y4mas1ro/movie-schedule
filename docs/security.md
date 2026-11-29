# 依存関係の脆弱性チェック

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
