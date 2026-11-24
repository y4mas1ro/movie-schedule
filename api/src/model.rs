//! Worker ランタイムに依存しない型・バリデーション・クエリ組み立て。
//! ネイティブで `cargo test` できるようにここへ集約する。

use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Serialize};

pub const MAX_BATCH: usize = 200;

/// POST /api/movies の1件分
#[derive(Debug, Clone, Deserialize)]
pub struct MovieInput {
    #[serde(default = "default_source")]
    pub source: String,
    pub external_id: String,
    pub title: String,
    pub original_title: Option<String>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub release_date: String,
    pub end_date: Option<String>,
    #[serde(default)]
    pub genres: Vec<String>,
    /// カテゴリーの slug (例: "anime")。省略可。既にカテゴリーが付いている作品は上書きしない
    #[serde(default)]
    pub category: Option<String>,
}

fn default_source() -> String {
    "tmdb".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpsertRequest {
    pub movies: Vec<MovieInput>,
}

#[derive(Debug, Serialize)]
pub struct UpsertResponse {
    pub upserted: usize,
}

/// D1 から読み出した行
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieRow {
    pub id: i64,
    pub source: String,
    pub external_id: String,
    pub title: String,
    pub original_title: Option<String>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub release_date: String,
    pub end_date: Option<String>,
    pub genres: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub note_interested: Option<i64>,
    #[serde(default)]
    pub note_watched: Option<i64>,
    #[serde(default)]
    pub note_memo: Option<String>,
    #[serde(default)]
    pub note_updated_at: Option<String>,
    #[serde(default)]
    pub category_id: Option<i64>,
    #[serde(default)]
    pub category_slug: Option<String>,
    #[serde(default)]
    pub category_name: Option<String>,
}

/// カテゴリー (GET /api/categories)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Category {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub sort_order: i64,
}

/// 一覧APIで作品に付けるカテゴリー
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CategoryRef {
    pub id: i64,
    pub slug: String,
    pub name: String,
}

pub const CATEGORY_LIST_SQL: &str =
    "SELECT id, slug, name, sort_order FROM categories ORDER BY sort_order ASC, id ASC";

/// 登録リクエストのカテゴリー slug がすべて既存のものか確認する
pub fn check_categories(movies: &[MovieInput], known: &[String]) -> Result<(), String> {
    for m in movies {
        if let Some(c) = &m.category {
            if !known.iter().any(|k| k == c) {
                return Err(format!(
                    "unknown category: {c} (external_id={}, known: {})",
                    m.external_id,
                    known.join(", ")
                ));
            }
        }
    }
    Ok(())
}

/// 自分用のチェック・感想メモ
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub interested: bool,
    pub watched: bool,
    pub memo: Option<String>,
    pub updated_at: String,
}

pub const MAX_MEMO_CHARS: usize = 2000;

/// PUT /api/movies/:id/note のリクエスト。省略した項目は false / null として保存する
#[derive(Debug, Clone, Deserialize)]
pub struct NoteInput {
    #[serde(default)]
    pub interested: bool,
    #[serde(default)]
    pub watched: bool,
    #[serde(default)]
    pub memo: Option<String>,
}

impl NoteInput {
    /// memo の前後空白を除去し、空なら null、上限文字数を超えたらエラー
    pub fn normalize(mut self) -> Result<Self, String> {
        self.memo = self
            .memo
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty());
        if let Some(m) = &self.memo {
            if m.chars().count() > MAX_MEMO_CHARS {
                return Err(format!("memo must be at most {MAX_MEMO_CHARS} characters"));
            }
        }
        Ok(self)
    }
}

/// D1 から読み出した movie_notes の行
#[derive(Debug, Clone, Deserialize)]
pub struct NoteRow {
    pub interested: i64,
    pub watched: i64,
    pub memo: Option<String>,
    pub updated_at: String,
}

impl From<NoteRow> for Note {
    fn from(r: NoteRow) -> Self {
        Note {
            interested: r.interested != 0,
            watched: r.watched != 0,
            memo: r.memo,
            updated_at: r.updated_at,
        }
    }
}

/// パスパラメータの作品IDを検証する (正の整数のみ)
pub fn parse_movie_id(s: &str) -> Option<i64> {
    s.parse::<i64>().ok().filter(|id| *id > 0)
}

pub const NOTE_UPSERT_SQL: &str = "INSERT INTO movie_notes (movie_id, interested, watched, memo, updated_at) \
 VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) \
 ON CONFLICT (movie_id) DO UPDATE SET \
 interested = excluded.interested, watched = excluded.watched, memo = excluded.memo, \
 updated_at = excluded.updated_at \
 RETURNING interested, watched, memo, updated_at";

/// 一覧APIのレスポンス要素
#[derive(Debug, Serialize)]
pub struct Movie {
    pub id: i64,
    pub source: String,
    pub external_id: String,
    pub title: String,
    pub original_title: Option<String>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub release_date: String,
    pub end_date: Option<String>,
    pub genres: Vec<String>,
    /// now_playing | upcoming | ended
    pub status: &'static str,
    pub updated_at: String,
    /// チェック・メモ。未登録なら null
    pub note: Option<Note>,
    /// カテゴリー。未分類なら null
    pub category: Option<CategoryRef>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StatusFilter {
    All,
    NowPlaying,
    Upcoming,
}

impl StatusFilter {
    pub fn parse(s: Option<&str>) -> Result<Self, String> {
        match s.unwrap_or("all") {
            "all" => Ok(Self::All),
            "now_playing" => Ok(Self::NowPlaying),
            "upcoming" => Ok(Self::Upcoming),
            other => Err(format!("unknown status: {other}")),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ListConfig {
    pub today: NaiveDate,
    pub default_run_days: i64,
    pub upcoming_window_days: i64,
}

pub fn parse_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

pub fn fmt_date(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

impl MovieInput {
    /// 前後の空白を除去し、必須項目と日付形式を検証する
    pub fn normalize(mut self) -> Result<Self, String> {
        self.source = self.source.trim().to_string();
        self.external_id = self.external_id.trim().to_string();
        self.title = self.title.trim().to_string();
        if self.source.is_empty() {
            return Err("source is empty".into());
        }
        if self.external_id.is_empty() {
            return Err("external_id is empty".into());
        }
        if self.title.is_empty() {
            return Err(format!("title is empty (external_id={})", self.external_id));
        }
        let release = parse_date(&self.release_date).ok_or_else(|| {
            format!(
                "release_date must be YYYY-MM-DD (external_id={})",
                self.external_id
            )
        })?;
        if let Some(end) = self.end_date.as_deref().filter(|s| !s.is_empty()) {
            let end_d = parse_date(end).ok_or_else(|| {
                format!("end_date must be YYYY-MM-DD (external_id={})", self.external_id)
            })?;
            if end_d < release {
                return Err(format!(
                    "end_date is before release_date (external_id={})",
                    self.external_id
                ));
            }
        } else {
            self.end_date = None;
        }
        self.category = self
            .category
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        if let Some(url) = self.poster_url.as_deref() {
            if !url.is_empty() && !url.starts_with("https://") {
                return Err(format!(
                    "poster_url must be https (external_id={})",
                    self.external_id
                ));
            }
        }
        Ok(self)
    }

    pub fn genres_json(&self) -> String {
        serde_json::to_string(&self.genres).unwrap_or_else(|_| "[]".into())
    }
}

pub fn validate_batch(req: UpsertRequest) -> Result<Vec<MovieInput>, String> {
    if req.movies.is_empty() {
        return Err("movies is empty".into());
    }
    if req.movies.len() > MAX_BATCH {
        return Err(format!("too many movies (max {MAX_BATCH})"));
    }
    req.movies.into_iter().map(MovieInput::normalize).collect()
}

/// 上映終了日。end_date が無ければ release_date + default_run_days とみなす
pub fn effective_end(row: &MovieRow, cfg: &ListConfig) -> Option<NaiveDate> {
    match row.end_date.as_deref().and_then(parse_date) {
        Some(d) => Some(d),
        None => parse_date(&row.release_date).map(|r| r + Duration::days(cfg.default_run_days)),
    }
}

pub fn status_of(row: &MovieRow, cfg: &ListConfig) -> &'static str {
    let release = parse_date(&row.release_date);
    match release {
        Some(r) if r > cfg.today => "upcoming",
        _ => match effective_end(row, cfg) {
            Some(e) if e < cfg.today => "ended",
            _ => "now_playing",
        },
    }
}

/// 作品・メモ・カテゴリーを結合して MovieRow の形で読み出す SELECT (WHERE 句なし)
const MOVIE_SELECT_SQL: &str = "SELECT m.id, m.source, m.external_id, m.title, m.original_title, m.overview, m.poster_url, \
 m.release_date, m.end_date, m.genres, m.created_at, m.updated_at, \
 n.interested AS note_interested, n.watched AS note_watched, n.memo AS note_memo, \
 n.updated_at AS note_updated_at, \
 c.id AS category_id, c.slug AS category_slug, c.name AS category_name \
 FROM movies m LEFT JOIN movie_notes n ON n.movie_id = m.id \
 LEFT JOIN categories c ON c.id = m.category_id";

/// 詳細取得 (GET /api/movies/:id) の SQL。?1 は作品ID。上映終了・公開前の作品も返す
pub fn detail_query() -> String {
    format!("{MOVIE_SELECT_SQL} WHERE m.id = ?1")
}

/// 詳細APIのレスポンス
#[derive(Debug, Serialize)]
pub struct MovieDetail {
    pub today: String,
    /// 上映終了日。end_date が無ければ公開日 + DEFAULT_RUN_DAYS の目安
    pub effective_end_date: Option<String>,
    pub movie: Movie,
}

/// 詳細APIのレスポンスを組み立てる。感想メモは非公開なので include_memo が false なら伏せる
pub fn to_movie_detail(row: MovieRow, cfg: &ListConfig, include_memo: bool) -> MovieDetail {
    let effective_end_date = effective_end(&row, cfg).map(fmt_date);
    let mut movie = to_movie(row, cfg);
    if !include_memo {
        if let Some(n) = movie.note.as_mut() {
            n.memo = None;
        }
    }
    MovieDetail {
        today: fmt_date(cfg.today),
        effective_end_date,
        movie,
    }
}

/// 一覧取得のSQLとバインド値 (すべて文字列) を返す
pub fn list_query(filter: StatusFilter, include_expired: bool, cfg: &ListConfig) -> (String, Vec<String>) {
    let today = fmt_date(cfg.today);
    let upcoming_limit = fmt_date(cfg.today + Duration::days(cfg.upcoming_window_days));
    let run_mod = format!("+{} days", cfg.default_run_days);

    let mut sql = format!("{MOVIE_SELECT_SQL} WHERE 1=1");
    let mut binds: Vec<String> = Vec::new();

    // 上映予定は今日から upcoming_window_days 日先まで
    sql.push_str(" AND m.release_date <= ?");
    binds.push(upcoming_limit);

    if !include_expired {
        sql.push_str(" AND COALESCE(m.end_date, date(m.release_date, ?)) >= ?");
        binds.push(run_mod);
        binds.push(today.clone());
    }

    match filter {
        StatusFilter::All => {}
        StatusFilter::NowPlaying => {
            sql.push_str(" AND m.release_date <= ?");
            binds.push(today);
        }
        StatusFilter::Upcoming => {
            sql.push_str(" AND m.release_date > ?");
            binds.push(today);
        }
    }

    sql.push_str(" ORDER BY m.release_date ASC, m.title ASC");
    (sql, binds)
}

pub fn to_movie(row: MovieRow, cfg: &ListConfig) -> Movie {
    let status = status_of(&row, cfg);
    let genres = row
        .genres
        .as_deref()
        .and_then(|g| serde_json::from_str(g).ok())
        .unwrap_or_default();
    let note = row.note_updated_at.clone().map(|updated_at| Note {
        interested: row.note_interested.unwrap_or(0) != 0,
        watched: row.note_watched.unwrap_or(0) != 0,
        memo: row.note_memo.clone(),
        updated_at,
    });
    let category = match (row.category_id, row.category_slug, row.category_name) {
        (Some(id), Some(slug), Some(name)) => Some(CategoryRef { id, slug, name }),
        _ => None,
    };
    Movie {
        id: row.id,
        source: row.source,
        external_id: row.external_id,
        title: row.title,
        original_title: row.original_title,
        overview: row.overview,
        poster_url: row.poster_url,
        release_date: row.release_date,
        end_date: row.end_date,
        genres,
        status,
        updated_at: row.updated_at,
        note,
        category,
    }
}

/// タイミング攻撃を避けるための定数時間比較
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// ?10 はカテゴリー slug (NULL 可)。既にカテゴリーが付いている作品は管理画面での変更を優先して上書きしない
pub const UPSERT_SQL: &str = "INSERT INTO movies \
 (source, external_id, title, original_title, overview, poster_url, release_date, end_date, genres, category_id) \
 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, (SELECT id FROM categories WHERE slug = ?10)) \
 ON CONFLICT (source, external_id) DO UPDATE SET \
 title = excluded.title, original_title = excluded.original_title, overview = excluded.overview, \
 poster_url = excluded.poster_url, release_date = excluded.release_date, end_date = excluded.end_date, \
 genres = excluded.genres, category_id = COALESCE(movies.category_id, excluded.category_id), \
 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> ListConfig {
        ListConfig {
            today: NaiveDate::from_ymd_opt(2026, 11, 22).unwrap(),
            default_run_days: 90,
            upcoming_window_days: 90,
        }
    }

    fn input(json: &str) -> MovieInput {
        serde_json::from_str(json).unwrap()
    }

    fn row(release: &str, end: Option<&str>) -> MovieRow {
        MovieRow {
            id: 1,
            source: "tmdb".into(),
            external_id: "1".into(),
            title: "t".into(),
            original_title: None,
            overview: None,
            poster_url: None,
            release_date: release.into(),
            end_date: end.map(Into::into),
            genres: Some("[\"SF\"]".into()),
            created_at: String::new(),
            updated_at: String::new(),
            note_interested: None,
            note_watched: None,
            note_memo: None,
            note_updated_at: None,
            category_id: None,
            category_slug: None,
            category_name: None,
        }
    }

    #[test]
    fn normalize_ok_and_defaults() {
        let m = input(r#"{"external_id":" 42 ","title":" 映画 ","release_date":"2026-12-01","end_date":""}"#)
            .normalize()
            .unwrap();
        assert_eq!(m.source, "tmdb");
        assert_eq!(m.external_id, "42");
        assert_eq!(m.title, "映画");
        assert_eq!(m.end_date, None);
        assert_eq!(m.genres_json(), "[]");
    }

    #[test]
    fn normalize_rejects_bad_input() {
        assert!(input(r#"{"external_id":"1","title":"a","release_date":"2026/12/01"}"#).normalize().is_err());
        assert!(input(r#"{"external_id":"1","title":"","release_date":"2026-12-01"}"#).normalize().is_err());
        assert!(input(r#"{"external_id":"1","title":"a","release_date":"2026-12-01","end_date":"2026-11-01"}"#)
            .normalize()
            .is_err());
        assert!(input(r#"{"external_id":"1","title":"a","release_date":"2026-12-01","poster_url":"http://x"}"#)
            .normalize()
            .is_err());
    }

    #[test]
    fn batch_limits() {
        assert!(validate_batch(UpsertRequest { movies: vec![] }).is_err());
        let one = input(r#"{"external_id":"1","title":"a","release_date":"2026-12-01"}"#);
        assert!(validate_batch(UpsertRequest { movies: vec![one.clone(); MAX_BATCH + 1] }).is_err());
        assert_eq!(validate_batch(UpsertRequest { movies: vec![one] }).unwrap().len(), 1);
    }

    #[test]
    fn status_rules() {
        let c = cfg();
        assert_eq!(status_of(&row("2026-12-01", None), &c), "upcoming");
        assert_eq!(status_of(&row("2026-11-01", None), &c), "now_playing");
        assert_eq!(status_of(&row("2026-11-01", Some("2026-11-21")), &c), "ended");
        assert_eq!(status_of(&row("2026-11-01", Some("2026-11-22")), &c), "now_playing");
        // end_date なし: 公開から90日で終了扱い
        assert_eq!(status_of(&row("2026-08-01", None), &c), "ended");
    }

    #[test]
    fn query_binds() {
        let c = cfg();
        let (sql, b) = list_query(StatusFilter::NowPlaying, false, &c);
        assert_eq!(sql.matches('?').count(), b.len());
        assert_eq!(b, vec!["2027-02-20", "+90 days", "2026-11-22", "2026-11-22"]);
        let (sql, b) = list_query(StatusFilter::All, true, &c);
        assert_eq!(sql.matches('?').count(), b.len());
        assert!(!sql.contains("COALESCE"));
    }

    #[test]
    fn to_movie_parses_genres() {
        let m = to_movie(row("2026-11-01", None), &cfg());
        assert_eq!(m.genres, vec!["SF"]);
        assert_eq!(m.status, "now_playing");
    }

    #[test]
    fn to_movie_note() {
        assert_eq!(to_movie(row("2026-11-01", None), &cfg()).note, None);
        let mut r = row("2026-11-01", None);
        r.note_interested = Some(1);
        r.note_watched = Some(0);
        r.note_memo = Some("良かった".into());
        r.note_updated_at = Some("2026-11-22T00:00:00Z".into());
        let n = to_movie(r, &cfg()).note.unwrap();
        assert!(n.interested);
        assert!(!n.watched);
        assert_eq!(n.memo.as_deref(), Some("良かった"));
    }

    #[test]
    fn detail_query_by_id() {
        let sql = detail_query();
        assert!(sql.ends_with("WHERE m.id = ?1"));
        assert!(sql.contains("LEFT JOIN movie_notes"));
        assert!(sql.contains("LEFT JOIN categories"));
        // 一覧と違い、期限切れや公開日の条件は付けない
        assert!(!sql.contains("release_date <="));
    }

    #[test]
    fn detail_effective_end_and_status() {
        let d = to_movie_detail(row("2026-01-01", None), &cfg(), false);
        assert_eq!(d.today, "2026-11-22");
        assert_eq!(d.effective_end_date.as_deref(), Some("2026-04-01"));
        assert_eq!(d.movie.status, "ended");
        let d = to_movie_detail(row("2026-11-01", Some("2026-12-31")), &cfg(), false);
        assert_eq!(d.effective_end_date.as_deref(), Some("2026-12-31"));
        assert_eq!(d.movie.status, "now_playing");
    }

    #[test]
    fn detail_hides_memo_unless_authorized() {
        let with_note = || {
            let mut r = row("2026-11-01", None);
            r.note_interested = Some(1);
            r.note_watched = Some(1);
            r.note_memo = Some("ひみつ".into());
            r.note_updated_at = Some("2026-11-22T00:00:00Z".into());
            r
        };
        let public = to_movie_detail(with_note(), &cfg(), false).movie.note.unwrap();
        assert!(public.interested && public.watched);
        assert_eq!(public.memo, None);
        let json = serde_json::to_string(&to_movie_detail(with_note(), &cfg(), false)).unwrap();
        assert!(!json.contains("ひみつ"));
        let authed = to_movie_detail(with_note(), &cfg(), true).movie.note.unwrap();
        assert_eq!(authed.memo.as_deref(), Some("ひみつ"));
        // メモ未登録の作品は note が null のまま
        assert!(to_movie_detail(row("2026-11-01", None), &cfg(), false).movie.note.is_none());
    }

    #[test]
    fn note_input_normalize() {
        let n: NoteInput = serde_json::from_str(r#"{"memo":"  メモ  "}"#).unwrap();
        let n = n.normalize().unwrap();
        assert!(!n.interested && !n.watched);
        assert_eq!(n.memo.as_deref(), Some("メモ"));

        let n: NoteInput = serde_json::from_str(r#"{"interested":true,"memo":"   "}"#).unwrap();
        let n = n.normalize().unwrap();
        assert!(n.interested);
        assert_eq!(n.memo, None);

        // 文字数 (バイト数ではない) で判定する
        let ok = NoteInput { interested: false, watched: false, memo: Some("あ".repeat(MAX_MEMO_CHARS)) };
        assert!(ok.normalize().is_ok());
        let ng = NoteInput { interested: false, watched: false, memo: Some("あ".repeat(MAX_MEMO_CHARS + 1)) };
        assert!(ng.normalize().is_err());

        assert!(serde_json::from_str::<NoteInput>(r#"{"interested":"yes"}"#).is_err());
    }

    #[test]
    fn note_row_into_note() {
        let n: Note = NoteRow { interested: 0, watched: 1, memo: None, updated_at: "t".into() }.into();
        assert!(!n.interested && n.watched);
    }

    #[test]
    fn movie_id_parse() {
        assert_eq!(parse_movie_id("12"), Some(12));
        assert_eq!(parse_movie_id("0"), None);
        assert_eq!(parse_movie_id("-1"), None);
        assert_eq!(parse_movie_id("abc"), None);
    }

    #[test]
    fn ct_eq() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }

    #[test]
    fn category_normalize_and_check() {
        let m = input(r#"{"external_id":"1","title":"t","release_date":"2026-12-01","category":" anime "}"#)
            .normalize()
            .unwrap();
        assert_eq!(m.category.as_deref(), Some("anime"));
        let empty = input(r#"{"external_id":"2","title":"t","release_date":"2026-12-01","category":""}"#)
            .normalize()
            .unwrap();
        assert_eq!(empty.category, None);
        let none = input(r#"{"external_id":"3","title":"t","release_date":"2026-12-01"}"#)
            .normalize()
            .unwrap();
        assert_eq!(none.category, None);

        let known = vec!["anime".to_string(), "japanese".to_string()];
        assert!(check_categories(&[m.clone(), empty, none], &known).is_ok());
        let mut bad = m;
        bad.category = Some("horror".into());
        let err = check_categories(&[bad], &known).unwrap_err();
        assert!(err.contains("unknown category: horror"));
    }

    #[test]
    fn to_movie_category() {
        assert_eq!(to_movie(row("2026-11-01", None), &cfg()).category, None);
        let mut r = row("2026-11-01", None);
        r.category_id = Some(3);
        r.category_slug = Some("anime".into());
        r.category_name = Some("アニメ".into());
        assert_eq!(
            to_movie(r, &cfg()).category,
            Some(CategoryRef { id: 3, slug: "anime".into(), name: "アニメ".into() })
        );
    }

    #[test]
    fn upsert_keeps_existing_category() {
        assert!(UPSERT_SQL.contains("COALESCE(movies.category_id, excluded.category_id)"));
        assert_eq!(UPSERT_SQL.matches("?10").count(), 1);
    }
}
