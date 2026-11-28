//! Exact-origin CORS for browser clients (roadmap A4, ADR 021, docs/security.md).
//!
//! The allowed origins are trusted deployment configuration (`CORS_ALLOWED_ORIGINS`), never
//! derived from requests. An origin is compared byte for byte with the browser's `Origin`
//! header, so every configured value must already be in the serialized origin form browsers
//! send: lowercase scheme and host, no path, no trailing slash. HTTPS is required except for
//! plain HTTP on loopback hosts (local development).
//!
//! CORS only tells browsers which web origins may read responses. It is not authorization:
//! every protected route still requires a verified Cognito access token, and non-browser
//! clients (Android, curl) ignore CORS entirely.

use std::fmt;
use std::time::Duration;

use axum::Router;
use axum::http::{HeaderName, HeaderValue, Method, header};
use tower_http::cors::{AllowOrigin, CorsLayer};

/// Environment variable with the comma-separated list of allowed origins.
pub const CORS_ALLOWED_ORIGINS_ENV: &str = "CORS_ALLOWED_ORIGINS";

/// Upper bound on configured origins; more indicates a misconfiguration.
pub const MAX_ALLOWED_ORIGINS: usize = 10;

/// How long browsers may cache a preflight answer.
pub const PREFLIGHT_MAX_AGE: Duration = Duration::from_secs(600);

const LOOPBACK_HOSTS: [&str; 3] = ["localhost", "127.0.0.1", "[::1]"];
const MAX_ORIGIN_LENGTH: usize = 256;

/// A validated, non-empty list of exact origins.
#[derive(Clone, Eq, PartialEq)]
pub struct AllowedOrigins(Vec<String>);

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AllowedOriginsError {
    Empty,
    TooMany,
    /// An entry is not an exact `https://host[:port]` (or loopback `http://`) origin.
    InvalidOrigin,
}

impl fmt::Display for AllowedOriginsError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Empty => "no allowed origin configured",
            Self::TooMany => "too many allowed origins",
            Self::InvalidOrigin => {
                "every origin must be an exact https://host[:port] origin (http only on loopback), lowercase, without path or trailing slash"
            }
        })
    }
}

impl AllowedOrigins {
    /// Parses a comma-separated list. Surrounding whitespace of entries is ignored; empty
    /// entries, duplicates collapse to one origin.
    pub fn parse_list(value: &str) -> Result<Self, AllowedOriginsError> {
        let mut origins: Vec<String> = Vec::new();
        for entry in value.split(',').map(str::trim) {
            if entry.is_empty() {
                continue;
            }
            validate_origin(entry)?;
            if !origins.iter().any(|origin| origin == entry) {
                origins.push(entry.to_owned());
            }
        }
        if origins.is_empty() {
            return Err(AllowedOriginsError::Empty);
        }
        if origins.len() > MAX_ALLOWED_ORIGINS {
            return Err(AllowedOriginsError::TooMany);
        }
        Ok(Self(origins))
    }

    pub fn as_slice(&self) -> &[String] {
        &self.0
    }

    fn header_values(&self) -> Vec<HeaderValue> {
        self.0
            .iter()
            // Validation admits only visible ASCII, so every origin is a valid header value.
            .filter_map(|origin| HeaderValue::from_str(origin).ok())
            .collect()
    }
}

impl fmt::Debug for AllowedOrigins {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_tuple("AllowedOrigins")
            .field(&self.0)
            .finish()
    }
}

fn validate_origin(origin: &str) -> Result<(), AllowedOriginsError> {
    if origin.len() > MAX_ORIGIN_LENGTH {
        return Err(AllowedOriginsError::InvalidOrigin);
    }
    let (secure, authority) = if let Some(rest) = origin.strip_prefix("https://") {
        (true, rest)
    } else if let Some(rest) = origin.strip_prefix("http://") {
        (false, rest)
    } else {
        return Err(AllowedOriginsError::InvalidOrigin);
    };
    let (host, port) = split_host_port(authority)?;
    if !valid_host(host) {
        return Err(AllowedOriginsError::InvalidOrigin);
    }
    if let Some(port) = port {
        let valid_port = !port.is_empty()
            && port.len() <= 5
            && !port.starts_with('0')
            && port.chars().all(|c| c.is_ascii_digit())
            && port.parse::<u32>().is_ok_and(|value| value <= 65_535);
        if !valid_port {
            return Err(AllowedOriginsError::InvalidOrigin);
        }
    }
    if !secure && !LOOPBACK_HOSTS.contains(&host) {
        return Err(AllowedOriginsError::InvalidOrigin);
    }
    Ok(())
}

fn split_host_port(authority: &str) -> Result<(&str, Option<&str>), AllowedOriginsError> {
    if authority == "[::1]" {
        return Ok((authority, None));
    }
    if let Some(port) = authority.strip_prefix("[::1]:") {
        return Ok(("[::1]", Some(port)));
    }
    match authority.split_once(':') {
        Some((host, port)) => Ok((host, Some(port))),
        None => Ok((authority, None)),
    }
}

/// Lowercase DNS name (or IPv4/loopback literal): labels of `[a-z0-9-]`, no empty label,
/// no label starting or ending with `-`.
fn valid_host(host: &str) -> bool {
    if host == "[::1]" {
        return true;
    }
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
}

/// The CORS layer: exact origins, the API's methods and request headers, no credentials
/// (bearer tokens travel in `Authorization`, never in cookies), `Retry-After` readable so the
/// web client can honour 429 answers.
pub fn cors_layer(origins: &AllowedOrigins) -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins.header_values()))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
        .expose_headers([HeaderName::from_static("retry-after")])
        .allow_credentials(false)
        .max_age(PREFLIGHT_MAX_AGE)
}

/// Wraps the whole router, so preflight requests are answered before authentication and
/// error responses (401, 403, 429, 503) carry CORS headers the browser can read.
pub fn with_cors(router: Router, origins: &AllowedOrigins) -> Router {
    router.layer(cors_layer(origins))
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use axum::routing::get;
    use tower::ServiceExt;

    use super::*;

    const WEB: &str = "https://d111111abcdef8.cloudfront.net";

    #[test]
    fn accepts_exact_https_and_loopback_origins() {
        let origins = AllowedOrigins::parse_list(&format!(
            " {WEB} , http://localhost:4200,http://127.0.0.1:8080, http://[::1]:4200,https://app.example.test:8443,{WEB}"
        ))
        .unwrap();
        assert_eq!(
            origins.as_slice(),
            [
                WEB,
                "http://localhost:4200",
                "http://127.0.0.1:8080",
                "http://[::1]:4200",
                "https://app.example.test:8443",
            ]
        );
    }

    #[test]
    fn rejects_everything_that_is_not_an_exact_origin() {
        for value in [
            "*",
            "https://*.cloudfront.net",
            "http://app.example.test",
            "https://app.example.test/",
            "https://app.example.test/path",
            "https://App.Example.test",
            "https://app.example.test?x=1",
            "https://app.example.test#x",
            "https://user@app.example.test",
            "https://app.example.test:",
            "https://app.example.test:0",
            "https://app.example.test:65536",
            "https://app.example.test:08080",
            "https://-bad.example.test",
            "https://bad..example.test",
            "ftp://app.example.test",
            "app.example.test",
            "null",
            "https://app example.test",
        ] {
            assert_eq!(
                AllowedOrigins::parse_list(value),
                Err(AllowedOriginsError::InvalidOrigin),
                "{value}"
            );
        }
    }

    #[test]
    fn requires_at_least_one_and_at_most_ten_origins() {
        assert_eq!(
            AllowedOrigins::parse_list(" , ,"),
            Err(AllowedOriginsError::Empty)
        );
        let many: Vec<String> = (0..=MAX_ALLOWED_ORIGINS)
            .map(|index| format!("https://app{index}.example.test"))
            .collect();
        assert_eq!(
            AllowedOrigins::parse_list(&many.join(",")),
            Err(AllowedOriginsError::TooMany)
        );
    }

    fn app() -> Router {
        let origins = AllowedOrigins::parse_list(WEB).unwrap();
        with_cors(
            Router::new()
                .route("/health", get(|| async { "ok" }))
                .route(
                    "/api/lists",
                    get(|| async { StatusCode::UNAUTHORIZED }).post(|| async { "created" }),
                ),
            &origins,
        )
    }

    #[tokio::test]
    async fn preflight_from_an_allowed_origin_is_answered_without_reaching_routes() {
        let response = app()
            .oneshot(
                Request::builder()
                    .method(Method::OPTIONS)
                    .uri("/api/lists")
                    .header(header::ORIGIN, WEB)
                    .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
                    .header(
                        header::ACCESS_CONTROL_REQUEST_HEADERS,
                        "authorization,content-type",
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let headers = response.headers();
        assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_ORIGIN], WEB);
        let methods = headers[header::ACCESS_CONTROL_ALLOW_METHODS]
            .to_str()
            .unwrap();
        for method in ["GET", "POST", "PUT", "PATCH", "DELETE"] {
            assert!(methods.contains(method), "{methods}");
        }
        let allowed_headers = headers[header::ACCESS_CONTROL_ALLOW_HEADERS]
            .to_str()
            .unwrap();
        assert!(allowed_headers.contains("authorization"));
        assert!(allowed_headers.contains("content-type"));
        assert_eq!(headers[header::ACCESS_CONTROL_MAX_AGE], "600");
        assert!(
            headers
                .get(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
                .is_none()
        );
    }

    #[tokio::test]
    async fn other_origins_get_no_cors_grant() {
        for origin in [
            "https://evil.example.test",
            "https://d111111abcdef8.cloudfront.net.evil.example.test",
            "http://d111111abcdef8.cloudfront.net",
            "null",
        ] {
            let response = app()
                .oneshot(
                    Request::builder()
                        .method(Method::OPTIONS)
                        .uri("/api/lists")
                        .header(header::ORIGIN, origin)
                        .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert!(
                response
                    .headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .is_none(),
                "{origin}"
            );
        }
    }

    #[tokio::test]
    async fn error_responses_carry_cors_headers_and_vary_on_origin() {
        let response = app()
            .oneshot(
                Request::builder()
                    .uri("/api/lists")
                    .header(header::ORIGIN, WEB)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], WEB);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_EXPOSE_HEADERS],
            "retry-after"
        );
        let vary: Vec<_> = response
            .headers()
            .get_all(header::VARY)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .collect();
        assert!(
            vary.iter().any(|value| value.contains("origin")),
            "{vary:?}"
        );
    }
}
