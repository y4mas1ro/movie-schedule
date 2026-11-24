pub mod auth;
pub mod model;

use chrono::{DateTime, Duration};
use model::*;
use worker::*;

/// 日本の上映スケジュールなので「今日」は JST で判定する
fn today_jst() -> chrono::NaiveDate {
    let now_ms = Date::now().as_millis() as i64;
    let utc = DateTime::from_timestamp_millis(now_ms).unwrap_or_default();
    (utc + Duration::hours(9)).date_naive()
}

fn var_i64(env: &Env, name: &str, default: i64) -> i64 {
    env.var(name)
        .ok()
        .and_then(|v| v.to_string().parse().ok())
        .unwrap_or(default)
}

fn list_config(env: &Env) -> ListConfig {
    ListConfig {
        today: today_jst(),
        default_run_days: var_i64(env, "DEFAULT_RUN_DAYS", 90),
        upcoming_window_days: var_i64(env, "UPCOMING_WINDOW_DAYS", 90),
    }
}

fn cors(req: &Request, env: &Env) -> Cors {
    let allowed: Vec<String> = env
        .var("ALLOWED_ORIGINS")
        .map(|v| v.to_string())
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let origin = req.headers().get("Origin").ok().flatten();
    let mut c = Cors::new()
        .with_methods([Method::Get, Method::Post, Method::Put, Method::Options])
        .with_allowed_headers(["Content-Type", "Authorization"])
        .with_max_age(86400);
    if let Some(o) = origin.filter(|o| allowed.iter().any(|a| a == o)) {
        c = c.with_origins([o]);
    }
    c
}

fn json_error(msg: &str, status: u16) -> Result<Response> {
    Ok(Response::from_json(&serde_json::json!({ "error": msg }))?.with_status(status))
}

fn bearer(req: &Request) -> Option<String> {
    let header = req.headers().get("Authorization").ok().flatten()?;
    header.strip_prefix("Bearer ").map(str::to_string)
}

fn secret(env: &Env, name: &str) -> Option<String> {
    env.secret(name)
        .map(|s| s.to_string())
        .ok()
        .filter(|s| !s.trim().is_empty())
}

fn now_secs() -> i64 {
    (Date::now().as_millis() / 1000) as i64
}

/// スケジューラ用の API キー (Bearer API_KEY)
fn has_api_key(req: &Request, env: &Env) -> bool {
    match (secret(env, "API_KEY"), bearer(req)) {
        (Some(key), Some(token)) => constant_time_eq(token.as_bytes(), key.as_bytes()),
        _ => false,
    }
}

/// 管理画面のログインセッション (Bearer <セッショントークン>)。有効なら期限を返す
fn session_exp(req: &Request, env: &Env) -> Option<i64> {
    let secret = secret(env, "ADMIN_PASSCODE_HASH")?;
    auth::verify_session(&secret, &bearer(req)?, now_secs())
}

fn fmt_unix(secs: i64) -> String {
    DateTime::from_timestamp(secs, 0)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

fn too_many_attempts(retry_after: i64) -> Result<Response> {
    let mut resp = json_error("too many failed attempts, try again later", 429)?;
    resp.headers_mut().set("Retry-After", &retry_after.to_string())?;
    Ok(resp)
}

async fn login(mut req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let Some(stored) = secret(&ctx.env, "ADMIN_PASSCODE_HASH") else {
        return json_error("login is not configured", 503);
    };
    let hash = match auth::PasscodeHash::parse(&stored) {
        Ok(h) => h,
        Err(e) => {
            console_error!("{e}");
            return json_error("login is not configured", 503);
        }
    };
    let ip = req
        .headers()
        .get("CF-Connecting-IP")
        .ok()
        .flatten()
        .unwrap_or_else(|| "unknown".into());
    let ip_key = auth::ip_attempt_key(&ip);
    let now = now_secs();

    let db = ctx.env.d1("DB")?;
    db.prepare(auth::ATTEMPT_CLEANUP_SQL)
        .bind(&[((now - auth::ATTEMPT_RETENTION_SECS) as f64).into()])?
        .run()
        .await?;
    let rows: Vec<auth::AttemptRow> = db
        .prepare(auth::ATTEMPT_GET_SQL)
        .bind(&[ip_key.as_str().into(), auth::GLOBAL_ATTEMPT_KEY.into()])?
        .all()
        .await?
        .results()?;
    if let Some(wait) = auth::login_retry_after(&rows, &ip_key, now) {
        return too_many_attempts(wait);
    }

    let body: auth::LoginRequest = match req.json().await {
        Ok(b) => b,
        Err(_) => return json_error("passcode is required", 400),
    };
    if body.passcode.len() > auth::MAX_PASSCODE_BYTES || !hash.verify(&body.passcode) {
        let failure = |key: &str, window: i64| {
            db.prepare(auth::ATTEMPT_FAILURE_SQL)
                .bind(&[key.into(), (now as f64).into(), (window as f64).into()])
        };
        db.batch(vec![
            failure(&ip_key, auth::IP_WINDOW_SECS)?,
            failure(auth::GLOBAL_ATTEMPT_KEY, auth::GLOBAL_WINDOW_SECS)?,
        ])
        .await?;
        console_log!("login failed from {ip}");
        return json_error("invalid passcode", 401);
    }

    db.prepare(auth::ATTEMPT_CLEAR_SQL)
        .bind(&[ip_key.as_str().into()])?
        .run()
        .await?;
    let (token, exp) = auth::issue_session(&stored, now);
    Response::from_json(&serde_json::json!({ "token": token, "expires_at": fmt_unix(exp) }))
}

async fn get_session(req: Request, ctx: RouteContext<()>) -> Result<Response> {
    match session_exp(&req, &ctx.env) {
        Some(exp) => Response::from_json(&serde_json::json!({ "expires_at": fmt_unix(exp) })),
        None => json_error("unauthorized", 401),
    }
}

async fn list_movies(req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let url = req.url()?;
    let mut status = None;
    let mut include_expired = false;
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "status" => status = Some(v.to_string()),
            "include_expired" => include_expired = v == "true" || v == "1",
            _ => {}
        }
    }
    let filter = match StatusFilter::parse(status.as_deref()) {
        Ok(f) => f,
        Err(e) => return json_error(&e, 400),
    };
    let cfg = list_config(&ctx.env);
    let (sql, binds) = list_query(filter, include_expired, &cfg);
    let binds: Vec<wasm_bindgen::JsValue> = binds.into_iter().map(Into::into).collect();

    let db = ctx.env.d1("DB")?;
    let rows: Vec<MovieRow> = db.prepare(&sql).bind(&binds)?.all().await?.results()?;
    let movies: Vec<Movie> = rows.into_iter().map(|r| to_movie(r, &cfg)).collect();
    Response::from_json(&serde_json::json!({
        "today": fmt_date(cfg.today),
        "count": movies.len(),
        "movies": movies,
    }))
}

async fn get_movie(req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let Some(id) = ctx.param("id").and_then(|s| parse_movie_id(s)) else {
        return json_error("invalid movie id", 400);
    };
    let cfg = list_config(&ctx.env);
    let db = ctx.env.d1("DB")?;
    let row = db
        .prepare(detail_query())
        .bind(&[(id as f64).into()])?
        .first::<MovieRow>(None)
        .await?;
    let Some(row) = row else {
        return json_error("movie not found", 404);
    };
    // 感想メモはログイン中 or API キーのときだけ返す
    let include_memo = session_exp(&req, &ctx.env).is_some() || has_api_key(&req, &ctx.env);
    Response::from_json(&to_movie_detail(row, &cfg, include_memo))
}

async fn list_categories(_req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let db = ctx.env.d1("DB")?;
    let categories: Vec<Category> = db.prepare(CATEGORY_LIST_SQL).all().await?.results()?;
    Response::from_json(&serde_json::json!({ "categories": categories }))
}

async fn upsert_movies(mut req: Request, ctx: RouteContext<()>) -> Result<Response> {
    // 登録はスケジューラ専用 (ログインセッションでは不可)
    if !has_api_key(&req, &ctx.env) {
        return json_error("unauthorized", 401);
    }
    let body: UpsertRequest = match req.json().await {
        Ok(b) => b,
        Err(e) => return json_error(&format!("invalid json: {e}"), 400),
    };
    let movies = match validate_batch(body) {
        Ok(m) => m,
        Err(e) => return json_error(&e, 400),
    };

    let db = ctx.env.d1("DB")?;
    if movies.iter().any(|m| m.category.is_some()) {
        let cats: Vec<Category> = db.prepare(CATEGORY_LIST_SQL).all().await?.results()?;
        let known: Vec<String> = cats.into_iter().map(|c| c.slug).collect();
        if let Err(e) = check_categories(&movies, &known) {
            return json_error(&e, 400);
        }
    }
    let mut stmts = Vec::with_capacity(movies.len());
    for m in &movies {
        let genres = m.genres_json();
        let opt = |v: &Option<String>| -> wasm_bindgen::JsValue {
            v.as_deref()
                .filter(|s| !s.is_empty())
                .map(Into::into)
                .unwrap_or(wasm_bindgen::JsValue::NULL)
        };
        stmts.push(db.prepare(UPSERT_SQL).bind(&[
            m.source.as_str().into(),
            m.external_id.as_str().into(),
            m.title.as_str().into(),
            opt(&m.original_title),
            opt(&m.overview),
            opt(&m.poster_url),
            m.release_date.as_str().into(),
            opt(&m.end_date),
            genres.as_str().into(),
            opt(&m.category),
        ])?);
    }
    // batch はトランザクションとして実行される (全件成功 or 全件ロールバック)
    db.batch(stmts).await?;
    Response::from_json(&UpsertResponse { upserted: movies.len() })
}

async fn put_note(mut req: Request, ctx: RouteContext<()>) -> Result<Response> {
    // 管理画面からはログインセッション、スクリプトからは API キーで保存できる
    if session_exp(&req, &ctx.env).is_none() && !has_api_key(&req, &ctx.env) {
        return json_error("unauthorized", 401);
    }
    let Some(id) = ctx.param("id").and_then(|s| parse_movie_id(s)) else {
        return json_error("invalid movie id", 400);
    };
    let input: NoteInput = match req.json().await {
        Ok(b) => b,
        Err(e) => return json_error(&format!("invalid json: {e}"), 400),
    };
    let input = match input.normalize() {
        Ok(n) => n,
        Err(e) => return json_error(&e, 400),
    };

    let db = ctx.env.d1("DB")?;
    let exists = db
        .prepare("SELECT id FROM movies WHERE id = ?1")
        .bind(&[(id as f64).into()])?
        .first::<serde_json::Value>(None)
        .await?
        .is_some();
    if !exists {
        return json_error("movie not found", 404);
    }

    let memo = input
        .memo
        .as_deref()
        .map(Into::into)
        .unwrap_or(wasm_bindgen::JsValue::NULL);
    let row = db
        .prepare(NOTE_UPSERT_SQL)
        .bind(&[
            (id as f64).into(),
            (input.interested as i32).into(),
            (input.watched as i32).into(),
            memo,
        ])?
        .first::<NoteRow>(None)
        .await?;
    match row {
        Some(r) => Response::from_json(&Note::from(r)),
        None => json_error("failed to save note", 500),
    }
}

#[event(fetch)]
async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    let cors = cors(&req, &env);
    if req.method() == Method::Options {
        return Response::empty()?.with_status(204).with_cors(&cors);
    }
    let resp = Router::new()
        .get("/api/health", |_, _| Response::from_json(&serde_json::json!({ "ok": true })))
        .get_async("/api/movies", list_movies)
        .get_async("/api/movies/:id", get_movie)
        .get_async("/api/categories", list_categories)
        .post_async("/api/login", login)
        .get_async("/api/session", get_session)
        .post_async("/api/movies", upsert_movies)
        .put_async("/api/movies/:id/note", put_note)
        .run(req, env)
        .await;
    let resp = match resp {
        Ok(r) => r,
        Err(e) => {
            console_error!("unhandled error: {e}");
            json_error("internal error", 500)?
        }
    };
    resp.with_cors(&cors)
}
