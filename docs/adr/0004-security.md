# 0004. セキュリティ: 管理画面の認証、依存の脆弱性検知、外部送信と鍵の扱い

- ステータス: 採用（「業務で使うときの方針」は提案）
- 決定日: 2026-11-23（アプリの認証）、2026-11-29（脆弱性検知・外部送信・鍵）

## 背景

- 個人用アプリだが、荒らされて作り直したり、アカウントが停止されたりするのは避けたい。無料枠の範囲で、自分だけが知っているもので守りたい（2026-11-23）
- 依存の脆弱性チェックは、**業務で提案する前に個人で試す**目的で導入した。有料になるものは使わない（2026-11-29）
- 業務では **API キーを使うことが許されていない**（流出したときのリスク）。Claude を使うなら AWS 内（Bedrock）か、社員ごとに払い出されている Claude Code のアカウントで使いたい
- 構成図を作るまで、Zero Wire チェックが OSV にパッケージの名前と版を送っていることは見えていなかった。「何をどこに送っているか」は業務で論点になる

## 決定

### アプリの認証

1. **書き込みの API を分ける**
   - `POST /api/movies`（一括登録）は `Authorization: Bearer <API_KEY>` だけ。スケジューラ専用
   - `PUT /api/movies/:id/note`（チェック・感想メモ）はログインのトークンか API キー
   - 作品の削除・編集は実装しない（攻撃面を増やさない）
2. **管理画面はパスコード + Cloudflare Access の二重**（ユーザーの選択、2026-11-23）
   - パスコードはアプリ内で照合する。secret `ADMIN_PASSCODE_HASH` には `HMAC-SHA256(salt, passcode)` だけを置き、平文は置かない。Workers 無料枠の CPU 時間では PBKDF2 などを回せないので、総当たりは試行制限で防ぐ
   - 試行制限: 同じ接続元から15分で5回、全体で1時間に30回の失敗で締め出す（D1 の `login_attempts`）
   - トークンは署名付き（`s1.<期限>.<署名>`）で14日有効。署名鍵はパスコードのハッシュから導くので、パスコードを変えると発行済みのトークンはすべて無効になる
   - フロントと API は別サイトなので、トークンは Cookie ではなく localStorage に置く
   - Cloudflare Access（メールのワンタイム PIN、Free プラン）は**フロントの workers.dev にだけ**掛ける。API に掛けるとスケジューラの登録とブラウザからの fetch が止まるため
3. **CORS** は `ALLOWED_ORIGINS` に並べたオリジン（本番フロントと localhost）だけを許可する。`poster_url` は https のみ受け付ける
4. **secret の扱い**: `API_KEY` と `ADMIN_PASSCODE_HASH` は `wrangler secret` で入れ、リポジトリには置かない。secret の変更・本番デプロイ・`terraform apply` は人が行い、AI には任せない（CLAUDE.md）

### 依存の脆弱性検知

5. **Dependabot は検知（alerts）だけ、PR は Renovate が作る**
   - Dependency graph と Dependabot alerts をオンにする（public / private どちらも無料）。通知はメールなどで受け取る
   - **Dependabot security updates / version updates はオフ**。`.github/dependabot.yml` も置かない。Renovate と同じ PR が二重にできるため
   - Renovate は **Renovate GitHub App（Mend 提供、無料）** で動かす。Mend 側のモードは「Scan & Alert」。Renovate は Dependabot alerts（`vulnerabilityAlerts`）と OSV（`osvVulnerabilityAlerts`）を読み、脆弱性の修正 PR はすぐに `security` ラベルで作る
6. **版の固定**: npm と cargo の依存は固定版（`rangeStrategy: pin`）、GitHub Actions はコミット SHA で固定する（`helpers:pinGitHubActionDigests`）
7. **Zero Wire で「今日注目すべき重大な脆弱性」を見る**: Cloudflare Radar の Zero Wire（CVE のブリーフィング、RSS）を毎朝 GitHub Actions で取得し、このリポジトリの版と照合して、対応が必要なら Issue を作る。Renovate は「新しい版がある依存」を見るのに対し、Zero Wire は「重大な脆弱性が自分に当たるか」を見るので、役割が重ならない（手順は [0005](0005-workflow.md)）
   - Cloudflare には RSS のリクエストを送るだけで、こちらの情報は渡さない

### 外部送信と鍵

8. **GitHub Actions に Claude の API キー（`ANTHROPIC_API_KEY` / `CLAUDE_CODE_OAUTH_TOKEN`）を置かない**。Zero Wire チェックは機械判定（OSV の照合）だけで動かし、「要確認」の記事は Claude を通さずにそのまま Issue にする
9. **「要確認」の判断は Claude Code のスキル `zero-wire-triage` で行う**。今はローカルの Claude Code で Issue を読ませて、日本語の要約と要否の判断をさせる。Claude Code のルーティン（スケジュール実行）は**リサーチプレビュー**なので、セキュリティを説明できるようになるまではローカルで動作を確かめる。判断のルールはリポジトリのスキルに置くので、ルーティンに移るときもプロンプトは「スキルに従って」の1行で済み、担当者が替わってもルーティンを作り直すだけで引き継げる
10. **外部に何を送っているかを表にして管理する**（[security-architecture.md](../security-architecture.md)）

| 送り先 | 送るもの | 備考 |
|---|---|---|
| Cloudflare Radar（Zero Wire） | RSS のリクエストだけ | こちらの情報は送らない |
| OSV（api.osv.dev、Google） | lockfile の全パッケージの名前と版 | Zero Wire チェックの照合用。業務では論点 |
| Mend Renovate | （Mend がリポジトリを読みに来る） | Renovate の OSV 参照はデータベースをダウンロードして手元で照合するので、名前と版は送らない |
| GitHub（Dependabot） | （GitHub 内）依存グラフ | |
| Claude（Actions） | 送っていない | secret を登録していないため |
| Claude Code（担当者のアカウント） | Issue の内容、lockfile の版 | スキルを実行したときだけ |

### 業務で使うときの方針（提案）

- **OSV はオフライン照合にする**: 公式の osv-scanner のオフラインモードで、エコシステムごとのデータベース（zip）をダウンロードしてランナーの中で照合する。外に出るのは「npm のデータをください」というリクエストだけで、パッケージの名前と版は送らない。データベースは同じなので精度は落ちない。代わりに毎回のダウンロードで実行時間が延びる
- **Claude を Actions で使うなら Amazon Bedrock + GitHub OIDC**: 長期間有効なキーを GitHub に置かず、実行ごとに IAM ロールを一時的に引き受ける。呼び出しは自社の AWS アカウント内で完結し、CloudTrail で記録できる。ロールは対象のリポジトリ・ブランチとモデルに絞る
- **GitHub Copilot（GitHub Models、`actions/ai-inference`）も案の一つ**: 追加の secret が要らない。ただし利用上限を超えることが多いので、上限超えで評価が失敗しても「要確認」が Issue になる今の仕組みを前提にする
- **Claude Code（担当者のアカウント）で判断する案**: 上の 9。データの扱いは会社の Claude の契約（Team / Enterprise の条件）で確認する。ルーティンは環境のネットワーク設定で許可したドメイン（radar.cloudflare.com と GitHub）にしか出られないことを、説明の根拠にする
- **Renovate を Mend に読ませたくない場合**は、GitHub Actions 上で自前で動かす（`renovatebot/github-action`）

## 検討した選択肢

- **Cloudflare Access だけ / パスコードだけ**: Access だけだと API 側が守れず、パスコードだけだと画面を誰でも開ける。二重にした
- **Dependabot に PR も作らせる**: Renovate と重複するのでオフ。Renovate の方がグループ化・スケジュール・版の固定を細かく決められる
- **Zero Wire の照合で OSV を使わない（名前の一致だけ）**: 何も送らずに済むが、RSS には影響する版が文章でしか書かれていないので「影響あり」を機械的に判定できなくなり、「要確認」が増える。個人のリポジトリでは公開パッケージだけなので、今は OSV の API を使う
- **Actions に `CLAUDE_CODE_OAUTH_TOKEN` を置く**: 個人のサブスク向けで、業務の運用に持っていけない。`ANTHROPIC_API_KEY` は別料金で、業務ではキーの流出が問題になる。どちらも置かないことにした

## 結果

- 良くなること
  - 管理画面は Access とパスコードの2つを越えないと操作できず、パスコードの総当たりは試行制限で止まる
  - 脆弱性の修正は Renovate の PR として届き、重大なものは Zero Wire の Issue で気づける
  - GitHub に長期間有効な AI のキーが無いので、流出の心配が無い
  - 「何をどこに送っているか」を説明できる
- 引き受けること・残っている課題
  - ハッシュが HMAC-SHA256 なので、secret が漏れた場合の耐性は PBKDF2 などより低い（secret は Cloudflare から読み出せない前提）
  - トークンを localStorage に置くので、XSS があると盗まれうる。外部のスクリプトを読み込まない、ユーザー入力を HTML として出さないことで防ぐ
  - **一覧 API（`GET /api/movies`）は今も認証なしで感想メモを返している**（詳細 API はログイン時だけ返す）。別の Issue で直す候補
  - Actions に Claude が無いので、「要確認」は人がスキルを実行するまで判断されない
  - Zero Wire チェックは今も OSV の API に名前と版を送っている（公開パッケージだけなので実害はほぼ無い）

## 関連

- [docs/security.md](../security.md)、[docs/security-architecture.md](../security-architecture.md)（PR #23）、[README の管理画面のログイン](../../README.md#管理画面のログイン)
- `api/src/auth.rs`、`renovate.json`、`.github/workflows/zero-wire-check.yml`、`.claude/skills/zero-wire-triage`（PR #23）
- PR #14（ログイン）、#16（詳細 API とメモの非公開）、#18（Renovate）、#21（Zero Wire）、#23（構成図とスキル）、Issue #17、#19（Dependency Dashboard）
