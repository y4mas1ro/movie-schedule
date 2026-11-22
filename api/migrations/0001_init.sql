-- 映画マスタ。データ投入はスケジューラから POST /api/movies で upsert される。
CREATE TABLE IF NOT EXISTS movies (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  source         TEXT    NOT NULL DEFAULT 'tmdb',  -- データ源 (tmdb など)
  external_id    TEXT    NOT NULL,                 -- データ源側のID (TMDBのmovie id など)
  title          TEXT    NOT NULL,
  original_title TEXT,
  overview       TEXT,
  poster_url     TEXT,                             -- サムネイル画像の完全URL
  release_date   TEXT    NOT NULL,                 -- 公開日 YYYY-MM-DD
  end_date       TEXT,                             -- 上映終了(予定)日 YYYY-MM-DD。不明ならNULL
  genres         TEXT,                             -- JSON配列文字列 例: ["ドラマ","SF"]
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_movies_release_date ON movies (release_date);
CREATE INDEX IF NOT EXISTS idx_movies_end_date ON movies (end_date);

-- 自分用のチェック・感想メモ (API/画面は後続Issueで実装)
CREATE TABLE IF NOT EXISTS movie_notes (
  movie_id    INTEGER PRIMARY KEY REFERENCES movies (id) ON DELETE CASCADE,
  interested  INTEGER NOT NULL DEFAULT 0,  -- 気になる: 1
  watched     INTEGER NOT NULL DEFAULT 0,  -- 観た: 1
  memo        TEXT,
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
