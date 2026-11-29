# 0005. ワークフロー: CI、依存更新、Zero Wire の日次チェック、日次登録、Issue からの実装

- ステータス: 採用
- 決定日: 2026-11-22（CI・日次登録・Issue 運用）、2026-11-29（依存更新・Zero Wire）

## 背景

- 映画のデータは人が入力せず、Claude Code のスケジューラが調べて API に登録する
- コードの変更は GitHub の Issue に書き、AI に実装させる（1日1回、または随時依頼）
- 依存の更新と脆弱性のチェックは、なるべく自動で PR や Issue になってほしい。ただし判断（マージ・Issue のクローズ）は人がする
- 方針の理由は [0004](0004-security.md)。ここでは「いつ、何が動き、何ができるか」を決める

## 決定

### 全体

| 仕組み | いつ | 何が動くか | できるもの |
|---|---|---|---|
| CI（`.github/workflows/ci.yml`） | PR と main への push | `cargo test`・`clippy`・Wasm ビルド / `npm run check`・`build` / Zero Wire のテスト / `terraform fmt`・`validate` | チェック結果 |
| デプロイ（Workers Builds） | main へのマージ | マイグレーション適用 → Worker のデプロイ | 本番 |
| Renovate（Mend の App） | 通常の更新は毎週月曜 9時（JST）まで、脆弱性はすぐ | Dependabot alerts と OSV を読んで更新を探す | 更新 PR、脆弱性の修正 PR（`security`）、Dependency Dashboard（#19） |
| Dependabot alerts | push のたび | 依存グラフの脆弱性を検知 | アラートと通知 |
| Zero Wire check（`.github/workflows/zero-wire-check.yml`） | 毎朝 8:00（JST）と手動実行 | RSS 取得 → 棚卸し → OSV で照合 → 判定 | `zero-wire` ラベルの Issue |
| `zero-wire-triage` スキル | 人が依頼したとき（今はローカル） | Issue を読んで日本語で要約・判定 | Issue へのコメント、確認記録の PR |
| データ投入（Claude Code のスケジューラ） | 最初の1週間は毎日、その後は月1回 | 上映中と3ヶ月以内の公開予定を調べる | `POST /api/movies` での upsert |
| Issue からの実装（`issue-to-pr` スキル） | 1日1回、または随時 | 実装 → `code-reviewer` でレビュー → 修正 | PR |

### CI

- PR を出す前に `cd api && cargo test && cargo clippy --target wasm32-unknown-unknown -- -D warnings` と `cd web && npm run check && npm run build` を必ず通す
- Terraform は構成のチェックだけで、`apply` はしない（[0001](0001-infrastructure.md)）

### 依存の更新（Renovate）

- まとめ方: Astro と Svelte、wrangler（api と web で同じ版）、Rust の crate、GitHub Actions、Terraform をそれぞれ1つの PR にまとめる。メジャー更新はグループから外して個別の PR にする
- lockfile は毎月1日に更新する。同時に開く PR は5件まで
- **自動マージはしない**。CI が通ったら内容を見て人がマージする。脆弱性の PR は早めにマージする
- すぐに実行したいときは、Actions ではなく Dependency Dashboard（#19）のチェックボックスで Renovate を動かす

### Zero Wire の日次チェック

1. Zero Wire の RSS を取得する（取れなくても失敗にせず警告にする）
2. サーバーが無いので、lockfile・`infra/versions.tf`・ワークフロー・wrangler 設定から使っているものと版を棚卸しする
3. lockfile の全パッケージを OSV で照合し、記事を「影響あり / 要確認 / 該当なし」に分ける
4. 「影響あり」・OSV の未修正の脆弱性・照合の失敗・確認できていない「要確認」があれば Issue を作る。開いている Issue があれば追記し、同じ内容なら何もしない
5. 「要確認」は Claude の評価を通さずに Issue にする（Actions に AI のキーを置かないため。[0004](0004-security.md)）。人が `zero-wire-triage` スキルで一次確認し、該当なしと判断したものは確認記録（`.github/zero-wire-ack.json`、90日以内の期限付き）の PR で打ち消す

参考記事（[Zenn: Zero Wire を GitHub Actions で毎朝チェックする](https://zenn.dev/tomipetit/articles/zero-wire-github-actions)）はサーバーに SSH して版を調べているが、このアプリにはサーバーが無いので lockfile から調べる形に置き換えた。記事の安全策（AI に Bash を渡さない、照合結果が未修正なら必ず Issue にする、取得した文章は信頼しないデータとして扱う）は引き継ぐ。

### 日次のデータ登録

- Claude Code のスケジューラ（定期実行タスク）が調べて、`POST /api/movies` に 200件ずつ送る。`(source, external_id)` で upsert し、既に付いているカテゴリーは上書きしない
- 頻度は最初の1週間は毎日、その後は月1回。公開予定は長いスパンでしか変わらないため（ユーザーの判断、2026-11-22）
- データ源は TMDB を推奨としている（[scheduler.md](../scheduler.md)）。ただしクラウドの実行環境からは TMDB や映画.com に接続できず、初回の登録（435件）は映画.com をユーザーの PC のブラウザで読み取って行った（`source="eiga.com"`）。データ源は運用しながら決める

### Issue からの実装

- Issue に「完了条件」を書き、AI は `.claude/skills/issue-to-pr` に従って実装する。実装担当とは別の `code-reviewer` エージェントがレビューし、指摘が無くなるまで直してから PR を出す
- ブランチは `issue-<番号>-<説明>`、PR に `Closes #<番号>` を書き、PR テンプレートに沿う。範囲外の改修はしない
- 本番デプロイ・`terraform apply` / `import`・リモート D1 へのマイグレーションの手動適用・secret の変更は AI にさせない

## 検討した選択肢

- **Renovate を Actions で自前で動かす**: Mend にリポジトリを読ませずに済むが、個人で試す段階では App の方が手軽。業務向けの案として残す（[0004](0004-security.md)）
- **Zero Wire チェックで Claude を Actions から呼ぶ**: 仕組みとしては入っている（secret を登録すれば動く）が、キーを置かない方針で使っていない
- **Zero Wire のルーティン（Claude Code のスケジュール実行）で毎朝確認する**: リサーチプレビューのため、今はローカルで手動実行し、セキュリティを説明できるようになってから移る
- **毎日データを登録し続ける**: 映画の情報はそれほど頻繁に変わらないので、1週間後に月1回へ落とす

## 結果

- 良くなること
  - 依存の更新・脆弱性の修正・重大な脆弱性の通知が、PR と Issue として自動で届く。人はマージと判断だけをする
  - 判断のルール（スキル・CLAUDE.md）がリポジトリにあるので、ローカルでもルーティンでも、担当者が替わっても同じ手順で動く
- 引き受けること
  - Zero Wire の RSS が取れない日は警告だけで Issue にならないので、ときどき Actions のサマリーを確認する
  - 「要確認」は人がスキルを実行するまで判断されない
  - 日次登録のデータ源が確定しておらず、クラウドの実行環境から外部サイトに出られない制約がある
  - Workers Builds のプレビューを使わないので、PR の動作確認はローカルで行う

## 関連

- [docs/security.md](../security.md)、[docs/security-architecture.md](../security-architecture.md)（PR #23）、[docs/scheduler.md](../scheduler.md)、[CLAUDE.md](../../CLAUDE.md)
- `.github/workflows/ci.yml`、`.github/workflows/zero-wire-check.yml`、`renovate.json`、`.claude/skills/issue-to-pr`、`.claude/skills/zero-wire-triage`（PR #23）
- PR #2（issue-to-pr スキル）、#18（Renovate）、#20（Renovate 設定の移行）、#21（Zero Wire）、#23（構成図とスキル）、Issue #17、#19
