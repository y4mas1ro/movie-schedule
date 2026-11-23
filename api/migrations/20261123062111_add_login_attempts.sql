-- Migration: add_login_attempts
-- 管理画面ログインの失敗回数。総当たり対策として一定時間内の失敗数で締め出す。
-- key は 'ip:<接続元IP>' または全体の上限用の 'global'。時刻は UNIX 秒。
CREATE TABLE IF NOT EXISTS login_attempts (
  key           TEXT    PRIMARY KEY,
  failures      INTEGER NOT NULL,
  window_start  INTEGER NOT NULL
);
