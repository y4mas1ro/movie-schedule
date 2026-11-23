# データ投入スケジューラ

Claude Code のスケジューラ（定期実行タスク）で映画情報を集め、`POST /api/movies` に登録する。

## 頻度
- 運用開始から1週間: 毎日
- その後: 月1回（公開予定は長いスパンでしか変わらないため）

## 必要な情報（タスクの環境に設定）
- `MOVIE_API_BASE` … API Worker の URL
- `MOVIE_API_KEY` … Worker に設定した `API_KEY`
- `TMDB_API_TOKEN` … TMDB の API Read Access Token（推奨データ源）

## タスクのプロンプト例
```
日本で上映中の映画と、今日から3ヶ月以内に日本で公開予定の映画を集めて登録してください。

1. TMDB API (Authorization: Bearer $TMDB_API_TOKEN, language=ja-JP, region=JP) の
   /3/movie/now_playing と /3/movie/upcoming を全ページ取得する。
   upcoming は release_date が今日〜90日後のものだけ残す。
2. 各作品を次の形に変換する:
   source="tmdb", external_id=TMDBのid(文字列), title, original_title, overview,
   poster_url="https://image.tmdb.org/t/p/w342"+poster_path (poster_path が無ければ null),
   release_date (YYYY-MM-DD), end_date=null, genres=ジャンル名の配列 (/3/genre/movie/list?language=ja で変換)
   category=カテゴリーの slug（japanese / foreign / anime / documentary / stage / classic のどれか。判断できなければ省略）
3. 200件ずつ POST $MOVIE_API_BASE/api/movies
   (Authorization: Bearer $MOVIE_API_KEY, Content-Type: application/json) に送る。
4. 送信件数とエラーを報告する。
```

上映終了日が公式に分かる場合は `end_date` に入れる。無い場合、API側で公開日+90日（`DEFAULT_RUN_DAYS`）を過ぎたら一覧から外れる。

## カテゴリー
- 一覧画面はカテゴリーごとにまとめて表示する。カテゴリーの一覧は `GET /api/categories`（slug・表示名・並び順）。
- 登録時の `category` は slug で指定する。存在しない slug は 400 エラー、省略すると未分類。
- 既にカテゴリーが付いている作品は、再登録しても上書きしない（管理画面での変更を優先するため）。
