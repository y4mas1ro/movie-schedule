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
}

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

/// 一覧取得のSQLとバインド値 (すべて文字列) を返す
pub fn list_query(filter: StatusFilter, include_expired: bool, cfg: &ListConfig) -> (String, Vec<String>) {
    let today = fmt_date(cfg.today);
    let upcoming_limit = fmt_date(cfg.today + Duration::days(cfg.upcoming_window_days));
    let run_mod = format!("+{} days", cfg.default_run_days);

    let mut sql = String::from(
        "SELECT id, source, external_id, title, original_title, overview, poster_url, \
         release_date, end_date, genres, created_at, updated_at FROM movies WHERE 1=1",
    );
    let mut binds: Vec<String> = Vec::new();

    // 上映予定は今日から upcoming_window_days 日先まで
    sql.push_str(" AND release_date <= ?");
    binds.push(upcoming_limit);

    if !include_expired {
        sql.push_str(" AND COALESCE(end_date, date(release_date, ?)) >= ?");
        binds.push(run_mod);
        binds.push(today.clone());
    }

    match filter {
        StatusFilter::All => {}
        StatusFilter::NowPlaying => {
            sql.push_str(" AND release_date <= ?");
            binds.push(today);
        }
        StatusFilter::Upcoming => {
            sql.push_str(" AND release_date > ?");
            binds.push(today);
        }
    }

    sql.push_str(" ORDER BY release_date ASC, title ASC");
    (sql, binds)
}

pub fn to_movie(row: MovieRow, cfg: &ListConfig) -> Movie {
    let status = status_of(&row, cfg);
    let genres = row
        .genres
        .as_deref()
        .and_then(|g| serde_json::from_str(g).ok())
        .unwrap_or_default();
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
    }
}

/// タイミング攻撃を避けるための定数時間比較
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub const UPSERT_SQL: &str = "INSERT INTO movies \
 (source, external_id, title, original_title, overview, poster_url, release_date, end_date, genres) \
 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) \
 ON CONFLICT (source, external_id) DO UPDATE SET \
 title = excluded.title, original_title = excluded.original_title, overview = excluded.overview, \
 poster_url = excluded.poster_url, release_date = excluded.release_date, end_date = excluded.end_date, \
 genres = excluded.genres, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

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
    fn ct_eq() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
