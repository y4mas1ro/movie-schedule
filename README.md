# movie-schedule

上映中・公開予定の映画を一覧表示する個人用アプリ。

- フロント: Astro + Svelte（`web/`、Cloudflare Pages）
- API: Rust / workers-rs（`api/`、Cloudflare Workers + D1）
- データ投入: Claude Code スケジューラ → `POST /api/movies`（[docs/scheduler.md](docs/scheduler.md)）

開発ルールやローカル起動方法は [CLAUDE.md](CLAUDE.md) を参照。設計判断とその理由は [docs/adr/](docs/adr/README.md) にまとめている。

## API

### `GET /api/movies`
| クエリ | 値 | 説明 |
|---|---|---|
| `status` | `all`(既定) / `now_playing` / `upcoming` | 絞り込み |
| `include_expired` | `true` | 上映終了分も含める（管理画面用） |

```json
{ "today": "2026-11-22", "count": 1, "movies": [
  { "id": 1, "source": "tmdb", "external_id": "12345", "title": "作品名",
    "original_title": "Original", "overview": "あらすじ",
    "poster_url": "https://image.tmdb.org/t/p/w342/xxx.jpg",
    "release_date": "2026-11-01", "end_date": null, "genres": ["SF"],
    "status": "now_playing", "updated_at": "2026-11-22T01:00:00Z" } ] }
```

### `GET /api/movies/:id`
作品1件（詳細ページ `/movie?id=<ID>` 用）。上映終了・公開前の作品も返す。不正な ID は 400、無ければ 404。
感想メモ `note.memo` は `Authorization: Bearer <ログインのトークン or API_KEY>` があるときだけ返し、無ければ `null`。

```json
{ "today": "2026-11-24", "effective_end_date": "2027-01-30", "movie": { "id": 1, "title": "作品名", "...": "一覧と同じ形" } }
```
`effective_end_date` は上映終了日（`end_date`、無ければ公開日 + `DEFAULT_RUN_DAYS` の目安）。

### `POST /api/movies`（要 `Authorization: Bearer <API_KEY>`）
`(source, external_id)` が同じなら更新、無ければ追加。1リクエスト最大200件、全件トランザクション。

```json
{ "movies": [
  { "source": "tmdb", "external_id": "12345", "title": "作品名",
    "original_title": "Original", "overview": "あらすじ",
    "poster_url": "https://image.tmdb.org/t/p/w342/xxx.jpg",
    "release_date": "2026-11-01", "end_date": null, "genres": ["SF"] } ] }
```
→ `{ "upserted": 1 }`

必須: `external_id`, `title`, `release_date`(YYYY-MM-DD)。`source` 省略時は `tmdb`。`poster_url` は https のみ。

### 管理画面のログイン
管理画面はパスコードでログインする。パスコードはハッシュ化して secret `ADMIN_PASSCODE_HASH` に置く（下の「事前準備」）。

| エンドポイント | 認証 | 説明 |
|---|---|---|
| `POST /api/login` `{"passcode":"..."}` | なし | 成功で `{ "token": "s1....", "expires_at": "..." }`（14日有効）。失敗は 401、締め出し中は 429 + `Retry-After` |
| `GET /api/session` | `Bearer <token>` | トークンが有効なら `{ "expires_at": "..." }`、無効なら 401 |
| `PUT /api/movies/:id/note` | `Bearer <token>` または `Bearer <API_KEY>` | チェック・感想メモの保存 |

- 総当たり対策: 同じ接続元からの失敗が15分で5回、全体で1時間に30回を超えると、その間ログインできない（D1 の `login_attempts`）。
- パスコードを変える（secret を入れ直す）と、発行済みのトークンはすべて無効になる。
- `POST /api/movies` は従来どおり `API_KEY` だけで受け付ける（ログインのトークンでは登録できない）。
- フロントと API は別サイト（`workers.dev` は別ドメイン扱い）なので Cookie ではなく、トークンをブラウザの localStorage に保存して送る。

### `GET /api/health`
→ `{ "ok": true }`

## デプロイ（Cloudflare の GitHub 連携 / Workers Builds）

モノレポなので、Cloudflare 側で **Worker を2つ** 作り、それぞれ Root directory を指定する。
Worker 名は各 wrangler 設定の `name`（フロント `movie-schedule-front` / API `movie-schedule-api`）と一致させること。
リポジトリ直下には wrangler 設定が無いため、Root directory 未指定だと
`Could not detect a directory containing static files` で失敗する。

### 事前準備（初回のみ・手元で実行）
```sh
cd api
npx wrangler login
npx wrangler d1 create movie-schedule      # 出力された database_id を api/wrangler.toml に記入してコミット
npx wrangler secret put API_KEY            # 任意の長いランダム文字列
# 管理画面のパスコード (12文字以上)。入力は画面に出ず、ハッシュだけが secret に入る
npm run --silent passcode:hash | npx wrangler secret put ADMIN_PASSCODE_HASH
```

### API（movie-schedule-api）
| 項目 | 値 |
|---|---|
| Root directory | `api` |
| Build command | （空） |
| Deploy command | `npm run deploy` |

`npm run deploy` は `api/migrations/` の未適用マイグレーションを D1 に適用してから Worker をデプロイする。
適用済みかどうかは wrangler が D1 内に自動で作る `d1_migrations` テーブル（id / name / applied_at）で判定する。
マイグレーションのファイル名は UTC 日時の ID 付き（`YYYYMMDDHHMMSS_説明.sql`）。新規作成は `cd api && npm run db:new -- <説明>`。
Workers Builds の API トークンに **D1 の編集権限** が必要（足りないとデプロイ時に権限エラーになる）。

Rust のビルドは `api/wrangler.toml` の `[build]` で実行される（ビルド環境に Rust が無ければ rustup で入れる）。
デプロイ後、`api/wrangler.toml` の `ALLOWED_ORIGINS` にフロントの URL を追加する。

### フロント（movie-schedule-front）
| 項目 | 値 |
|---|---|
| Root directory | `web` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Build variables | `PUBLIC_API_BASE` = API の URL（例 `https://movie-schedule-api.<account>.workers.dev`） |

`web/wrangler.jsonc` で `dist/` を静的アセットとして配信する。

### PR ごとのプレビュービルドをスキップする
PR のプレビュービルドは使わない（#10）。両方の Worker で次のどちらかを設定する。
- Settings → Build → Branch control の **Enable Preview Builds をオフ**（推奨。GitHub にチェック自体が出なくなる）
- または Settings → Build の **Preview command** を `npm run ci:preview` にする（何もせず成功で終わる。`npx wrangler preview` は実行されない）

## インフラ（Terraform）
D1 と Worker の作成・設定は `infra/` の Terraform で管理する（デプロイは wrangler のまま）。手順は [infra/README.md](infra/README.md)。

## 手元からのデプロイ
```sh
cd api && npm run deploy
cd ../web && PUBLIC_API_BASE=https://movie-schedule-api.<account>.workers.dev npm run deploy
```
