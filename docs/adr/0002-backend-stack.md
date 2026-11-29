# 0002. バックエンド: Go ではなく Rust（workers-rs / Wasm）で書く

- ステータス: 採用
- 決定日: 2026-11-22

## 背景

- プロジェクトの当初の想定では、バックエンドは **Go** だった。ユーザーは Go か Rust を考えていた
- 実行基盤は Cloudflare Workers（[0001](0001-infrastructure.md)）。Workers で直接動くのは JavaScript / TypeScript か WebAssembly（Wasm）
- API の仕事は小さい: 映画の一覧・詳細、スケジューラからの一括登録（upsert）、チェック・感想メモの保存、管理画面のログイン
- 無料枠（CPU 時間 10ms / リクエスト）で動かしたい

## 決定

- API は **Rust + workers-rs（0.9）** で書き、Wasm にビルドして Workers で動かす。DB は D1 を workers-rs の `d1` 機能から使う
- コードの置き場所を分ける
  - `api/src/model.rs`: 型・バリデーション・SQL の組み立て
  - `api/src/auth.rs`: パスコードの照合、セッショントークン、ログイン試行の制限
  - `api/src/lib.rs`: ルーティングと D1 へのアクセスだけ
- `model.rs` と `auth.rs` は Worker に依存しない純粋なロジックにして、`cargo test` でユニットテストする。CI では `cargo clippy --target wasm32-unknown-unknown -- -D warnings` も通す
- 依存は最小限にする（`worker`、`serde`、`serde_json`、`chrono`、`sha2`、`hmac`）。追加するときは版を固定する
- Workers Builds のビルド環境には Rust が無いので、`api/wrangler.toml` の `[build]` で rustup と `worker-build` を入れてからビルドする

## 検討した選択肢

| 選択肢 | 評価 |
|---|---|
| **Go（TinyGo で Wasm）** | Workers で動かすには TinyGo 経由になり、標準ライブラリや依存の制約が多い |
| **Go（Cloudflare Containers）** | 普通の Go が使えるが、この規模の API には重く、無料枠に収めにくい |
| **Hono（TypeScript）+ 収集だけ Go** | Workers で定番の構成で手軽。ただ、ユーザーが Go か Rust で書きたいという希望があった |
| **Rust（workers-rs / Wasm）** | Workers の Wasm 対応が成熟していて、無料枠でも動かしやすい。**採用** |

ユーザーの判断（2026-11-22）: 「Go よりは Rust。成熟していそうなのと、無料枠で結構いけそうなので、WebAssembly でバックエンドを動かす」。

## 結果

- 良くなること
  - 型とバリデーションがコンパイル時に効き、ロジックを Worker なしでテストできる
  - 単一の Wasm にまとまり、Workers の無料枠で動いている
- 引き受けること
  - Rust のビルドが重く、Workers Builds のたびに rustup と `worker-build` を入れる時間がかかる
  - workers-rs は Cloudflare の JS API より機能の追加が遅れることがある
  - CPU 時間の制約から、パスコードのハッシュに PBKDF2 などの重い方式を使えない（HMAC-SHA256 にした。[0004](0004-security.md)）
  - プロジェクトの説明文（トピック）には今も「バックエンド Go」と書かれているが、実態は Rust。このリポジトリの docs は Rust で統一している

## 関連

- [CLAUDE.md の「構成」](../../CLAUDE.md)、[README の API](../../README.md#api)
- PR #1（土台）、#4（チェック・感想メモ）、#12（カテゴリー）、#14（ログイン）、#16（詳細 API）
