-- Migration: add_categories
-- 映画のカテゴリー。表示名 (name) と並び順 (sort_order) は後で管理画面から変更できる想定。
-- slug は登録API・スケジューラが使う固定キーなので、表示名を変えても変えない。
CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT    NOT NULL UNIQUE,
  name        TEXT    NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

INSERT OR IGNORE INTO categories (slug, name, sort_order) VALUES
  ('japanese',    '邦画',                 10),
  ('foreign',     '外国映画',             20),
  ('anime',       'アニメ',               30),
  ('documentary', 'ドキュメンタリー',     40),
  ('stage',       'ライブ・舞台・中継',   50),
  ('classic',     '旧作・リバイバル',     60);

-- 未分類は NULL。カテゴリーを消しても作品は残す
ALTER TABLE movies ADD COLUMN category_id INTEGER REFERENCES categories (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_movies_category_id ON movies (category_id);
