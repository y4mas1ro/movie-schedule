//! 管理画面のパスコードログイン。Worker 非依存の純粋なロジックだけを置き、ここでユニットテストする。
//!
//! - パスコードはハッシュ化して secret `ADMIN_PASSCODE_HASH` (`sha256$<salt hex>$<hash hex>`) に置く。
//!   生成は `npm run passcode:hash`。Workers 無料枠の CPU 時間 (10ms) では PBKDF2 等の重いハッシュを回せないため
//!   HMAC-SHA256(salt, passcode) にしている。secret は Cloudflare から読み出せないので、総当たりはログイン試行制限で防ぐ。
//! - ログインに成功すると署名付きのセッショントークン `s1.<期限UNIX秒>.<署名hex>` を返す。
//!   署名鍵は `ADMIN_PASSCODE_HASH` から導くので、パスコードを変えると発行済みのセッションはすべて無効になる。

use hmac::{Hmac, Mac};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

/// セッションの有効期間 (14日)
pub const SESSION_TTL_SECS: i64 = 14 * 24 * 60 * 60;
/// 同じ接続元からの失敗はこの回数まで (超えたら締め出し)
pub const IP_MAX_FAILURES: i64 = 5;
pub const IP_WINDOW_SECS: i64 = 15 * 60;
/// 接続元を変えながらの総当たり対策として、全体の失敗回数にも上限を設ける
pub const GLOBAL_MAX_FAILURES: i64 = 30;
pub const GLOBAL_WINDOW_SECS: i64 = 60 * 60;
/// これより古い記録は掃除する
pub const ATTEMPT_RETENTION_SECS: i64 = 24 * 60 * 60;
pub const MAX_PASSCODE_BYTES: usize = 256;

const TOKEN_PREFIX: &str = "s1";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok())
        .collect()
}

fn hmac(key: &[u8], msg: &[u8]) -> HmacSha256 {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(msg);
    mac
}

/// `ADMIN_PASSCODE_HASH` の中身
#[derive(Debug, Clone, PartialEq)]
pub struct PasscodeHash {
    salt: Vec<u8>,
    hash: Vec<u8>,
}

impl PasscodeHash {
    pub fn parse(s: &str) -> Result<Self, String> {
        let mut parts = s.trim().split('$');
        let (Some("sha256"), Some(salt), Some(hash), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err("ADMIN_PASSCODE_HASH must be sha256$<salt hex>$<hash hex>".into());
        };
        let salt = unhex(salt).filter(|s| s.len() >= 16).ok_or("invalid salt")?;
        let hash = unhex(hash).filter(|h| h.len() == 32).ok_or("invalid hash")?;
        Ok(Self { salt, hash })
    }

    /// 定数時間で照合する
    pub fn verify(&self, passcode: &str) -> bool {
        hmac(&self.salt, passcode.as_bytes()).verify_slice(&self.hash).is_ok()
    }
}

/// テストと生成スクリプトの検証用 (本番では Node のスクリプトで作る)
pub fn hash_passcode(salt: &[u8], passcode: &str) -> String {
    let h = hmac(salt, passcode.as_bytes()).finalize().into_bytes();
    format!("sha256${}${}", hex(salt), hex(&h))
}

fn session_mac(secret: &str, exp: i64) -> HmacSha256 {
    // 署名鍵はパスコードのハッシュそのものではなく、用途を混ぜて導出したものを使う
    let key = hmac(secret.as_bytes(), b"movie-schedule session key v1").finalize().into_bytes();
    hmac(&key, format!("{TOKEN_PREFIX}.{exp}").as_bytes())
}

/// セッショントークンを発行する。戻り値は (トークン, 期限UNIX秒)
pub fn issue_session(secret: &str, now: i64) -> (String, i64) {
    let exp = now + SESSION_TTL_SECS;
    let sig = session_mac(secret, exp).finalize().into_bytes();
    (format!("{TOKEN_PREFIX}.{exp}.{}", hex(&sig)), exp)
}

/// 有効なセッションなら期限 (UNIX秒) を返す
pub fn verify_session(secret: &str, token: &str, now: i64) -> Option<i64> {
    let mut parts = token.split('.');
    let (Some(TOKEN_PREFIX), Some(exp), Some(sig), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    let exp: i64 = exp.parse().ok()?;
    if exp <= now || exp > now + SESSION_TTL_SECS {
        return None;
    }
    let sig = unhex(sig)?;
    session_mac(secret, exp).verify_slice(&sig).ok()?;
    Some(exp)
}

/// login_attempts の行
#[derive(Debug, Clone, serde::Deserialize)]
pub struct AttemptRow {
    pub key: String,
    pub failures: i64,
    pub window_start: i64,
}

pub fn ip_attempt_key(ip: &str) -> String {
    format!("ip:{ip}")
}
pub const GLOBAL_ATTEMPT_KEY: &str = "global";

/// 締め出し中なら、あと何秒待てばよいかを返す
pub fn retry_after(row: Option<&AttemptRow>, now: i64, max_failures: i64, window_secs: i64) -> Option<i64> {
    let row = row?;
    let window_end = row.window_start + window_secs;
    (row.failures >= max_failures && now < window_end).then(|| window_end - now)
}

/// 接続元・全体のどちらかで締め出し中なら待ち秒数を返す
pub fn login_retry_after(rows: &[AttemptRow], ip_key: &str, now: i64) -> Option<i64> {
    let find = |k: &str| rows.iter().find(|r| r.key == k);
    let ip = retry_after(find(ip_key), now, IP_MAX_FAILURES, IP_WINDOW_SECS);
    let global = retry_after(find(GLOBAL_ATTEMPT_KEY), now, GLOBAL_MAX_FAILURES, GLOBAL_WINDOW_SECS);
    ip.into_iter().chain(global).max()
}

pub const ATTEMPT_GET_SQL: &str =
    "SELECT key, failures, window_start FROM login_attempts WHERE key IN (?1, ?2)";

/// ?1 key, ?2 現在時刻, ?3 窓の長さ。窓が過ぎていれば数え直す
/// (UPDATE の右辺はすべて更新前の値で評価される)
pub const ATTEMPT_FAILURE_SQL: &str = "INSERT INTO login_attempts (key, failures, window_start) VALUES (?1, 1, ?2) \
 ON CONFLICT (key) DO UPDATE SET \
 failures = CASE WHEN login_attempts.window_start <= ?2 - ?3 THEN 1 ELSE login_attempts.failures + 1 END, \
 window_start = CASE WHEN login_attempts.window_start <= ?2 - ?3 THEN ?2 ELSE login_attempts.window_start END";

pub const ATTEMPT_CLEAR_SQL: &str = "DELETE FROM login_attempts WHERE key = ?1";
pub const ATTEMPT_CLEANUP_SQL: &str = "DELETE FROM login_attempts WHERE window_start < ?1";

#[derive(Debug, serde::Deserialize)]
pub struct LoginRequest {
    pub passcode: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    const SALT: &[u8] = b"0123456789abcdef";

    #[test]
    fn passcode_roundtrip() {
        let stored = hash_passcode(SALT, "ひみつの合言葉");
        let h = PasscodeHash::parse(&stored).unwrap();
        assert!(h.verify("ひみつの合言葉"));
        assert!(!h.verify("ひみつの合言葉 "));
        assert!(!h.verify(""));
    }

    #[test]
    fn passcode_hash_parse_errors() {
        let ok = hash_passcode(SALT, "x");
        assert!(PasscodeHash::parse(&format!("  {ok}\n")).is_ok());
        assert!(PasscodeHash::parse("").is_err());
        assert!(PasscodeHash::parse("plain-passcode").is_err());
        assert!(PasscodeHash::parse(&ok.replacen("sha256", "md5", 1)).is_err());
        assert!(PasscodeHash::parse(&format!("{ok}$extra")).is_err());
        // salt が短すぎる / hash の長さ違い / hex でない
        assert!(PasscodeHash::parse(&hash_passcode(b"short", "x")).is_err());
        assert!(PasscodeHash::parse(&ok[..ok.len() - 2]).is_err());
        assert!(PasscodeHash::parse(&format!("{}zz", &ok[..ok.len() - 2])).is_err());
    }

    /// Node の生成スクリプト (scripts/hash-passcode.mjs) と同じ結果になること
    #[test]
    fn passcode_hash_matches_node_script() {
        // node -e "const c=require('crypto');console.log(c.createHmac('sha256',Buffer.from('30313233343536373839616263646566','hex')).update('test-pass').digest('hex'))"
        assert_eq!(
            hash_passcode(SALT, "test-pass"),
            format!("sha256${}$2d19fd6f366b8cf63d18c6281a5fc0d2de8943c28e433ba4eb270c2e08cd0f7e", hex(SALT))
        );
    }

    #[test]
    fn session_roundtrip() {
        let now = 1_800_000_000;
        let (token, exp) = issue_session("secret", now);
        assert_eq!(exp, now + SESSION_TTL_SECS);
        assert_eq!(verify_session("secret", &token, now), Some(exp));
        assert_eq!(verify_session("secret", &token, exp - 1), Some(exp));
        // 期限切れ・別の鍵 (パスコード変更後) は無効
        assert_eq!(verify_session("secret", &token, exp), None);
        assert_eq!(verify_session("other", &token, now), None);
    }

    #[test]
    fn session_rejects_tampering() {
        let now = 1_800_000_000;
        let (token, exp) = issue_session("secret", now);
        let sig = token.rsplit('.').next().unwrap();
        // 期限だけ延ばしても署名が合わない
        assert_eq!(verify_session("secret", &format!("s1.{}.{sig}", exp + 1), now), None);
        // 期間より先の期限は受け付けない
        let far = now + SESSION_TTL_SECS * 2;
        let forged_sig = session_mac("secret", far).finalize().into_bytes();
        assert_eq!(verify_session("secret", &format!("s1.{far}.{}", hex(&forged_sig)), now), None);
        for bad in ["", "s1", "s1..", "s2.1.00", &format!("{token}.x"), &token[..token.len() - 1]] {
            assert_eq!(verify_session("secret", bad, now), None, "{bad}");
        }
    }

    fn row(key: &str, failures: i64, window_start: i64) -> AttemptRow {
        AttemptRow { key: key.into(), failures, window_start }
    }

    #[test]
    fn retry_after_rules() {
        let now = 10_000;
        assert_eq!(retry_after(None, now, 5, 900), None);
        assert_eq!(retry_after(Some(&row("k", 4, now - 10)), now, 5, 900), None);
        assert_eq!(retry_after(Some(&row("k", 5, now - 10)), now, 5, 900), Some(890));
        // 窓が過ぎたら解除
        assert_eq!(retry_after(Some(&row("k", 9, now - 900)), now, 5, 900), None);
    }

    #[test]
    fn login_retry_after_takes_longest() {
        let now = 10_000;
        let ip = ip_attempt_key("203.0.113.1");
        let rows = vec![row(&ip, IP_MAX_FAILURES, now - 60), row(GLOBAL_ATTEMPT_KEY, 1, now)];
        assert_eq!(login_retry_after(&rows, &ip, now), Some(IP_WINDOW_SECS - 60));
        // 別の接続元は締め出されない
        assert_eq!(login_retry_after(&rows, &ip_attempt_key("198.51.100.2"), now), None);
        let rows = vec![row(&ip, IP_MAX_FAILURES, now - 60), row(GLOBAL_ATTEMPT_KEY, GLOBAL_MAX_FAILURES, now - 60)];
        assert_eq!(login_retry_after(&rows, &ip, now), Some(GLOBAL_WINDOW_SECS - 60));
        assert_eq!(login_retry_after(&[], &ip, now), None);
    }
}
