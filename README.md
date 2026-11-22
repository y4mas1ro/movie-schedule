# movie-schedule

上映中・公開予定の映画を一覧表示する個人用アプリ。

- フロント: Astro + Svelte（`web/`、Cloudflare Pages）
- API: Rust / workers-rs（`api/`、Cloudflare Workers + D1）
- データ投入: Claude Code スケジューラ → `POST /api/movies`（[docs/scheduler.md](docs/scheduler.md)）

開発ルールやローカル起動方法は [CLAUDE.md](CLAUDE.md) を参照。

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

### `GET /api/health`
→ `{ "ok": true }`

## 初回デプロイ手順
```sh
cd api
npx wrangler login
npx wrangler d1 create movie-schedule      # 出力された database_id を wrangler.toml に記入
npm run db:migrate:remote
npx wrangler secret put API_KEY            # 任意の長いランダム文字列
# wrangler.toml の ALLOWED_ORIGINS に Pages の URL を追加
npm run deploy

cd ../web
PUBLIC_API_BASE=https://movie-schedule-api.<account>.workers.dev npm run build
npx wrangler pages deploy dist --project-name movie-schedule
```
