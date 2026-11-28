//! Production wiring of the HTTP adapter (roadmap A4, ADR 021).
//!
//! [`compose`] turns a validated [`RuntimeConfig`], a persistence adapter and an identity
//! provider into the complete application: Cognito verification, random identifiers,
//! invitation token generation and hashing, the per-principal token bucket, the configured
//! invitation base URL, the identity provider for account deletion (ADR 024) and exact-origin
//! CORS around the whole router. The Lambda binary (`src/main.rs`) only adds the DynamoDB and
//! Cognito clients and the Lambda runtime; the wiring itself is generic over the repository
//! so that it is tested here against the in-memory adapters.

use std::fmt;
use std::sync::Arc;

use axum::Router;
use einkaufio_adapters::ids::RandomIdGenerator;
use einkaufio_adapters::invitation_tokens::{
    SecureInvitationTokenGenerator, Sha256InvitationTokenHasher, SystemClock,
};
use einkaufio_adapters::token_bucket::TokenBucketRateLimiter;
use einkaufio_application::IdentityAccountDeleter;

use crate::config::{ConfigError, RuntimeConfig};
use crate::cors::with_cors;
use crate::http::{ApiState, HouseholdServices, Repositories, router};

/// Why the function refused to start. Displayed in the init log; never contains values.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum StartupError {
    Config(ConfigError),
    /// The Cognito verifier could not be constructed.
    Authentication,
    /// The throttling settings were rejected by the rate limiter.
    RateLimit,
}

impl fmt::Display for StartupError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Config(error) => write!(formatter, "configuration error: {error}"),
            Self::Authentication => formatter.write_str("Cognito token verifier unavailable"),
            Self::RateLimit => formatter.write_str("invalid throttling settings"),
        }
    }
}

impl std::error::Error for StartupError {}

impl From<ConfigError> for StartupError {
    fn from(error: ConfigError) -> Self {
        Self::Config(error)
    }
}

/// Builds the application router around `repositories` and `identity`.
pub fn compose<R: Repositories>(
    config: &RuntimeConfig,
    repositories: Arc<R>,
    identity: Arc<dyn IdentityAccountDeleter>,
) -> Result<Router, StartupError> {
    let ids = Arc::new(RandomIdGenerator::new());
    let rate_limiter = TokenBucketRateLimiter::try_new(
        config.rate_limit.capacity,
        config.rate_limit.refill_per_second,
        TokenBucketRateLimiter::DEFAULT_MAX_TRACKED,
    )
    .map_err(|_| StartupError::RateLimit)?;
    let households = HouseholdServices {
        household_ids: ids.clone(),
        invitation_ids: ids.clone(),
        tokens: Arc::new(SecureInvitationTokenGenerator::new()),
        hasher: Arc::new(Sha256InvitationTokenHasher),
        clock: Arc::new(SystemClock),
        invitation_base_url: config.invitation_base_url.clone(),
    };
    let state = ApiState::from_cognito_config(
        config.cognito.clone(),
        repositories,
        ids.clone(),
        ids,
        Arc::new(rate_limiter),
        households,
    )
    .map_err(|_| StartupError::Authentication)?
    .with_identity_provider(identity);
    Ok(with_cors(router(state), &config.cors_origins))
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use axum::body::{Body, to_bytes};
    use axum::http::{Method, Request, StatusCode, header};
    use einkaufio_adapters::in_memory::InMemoryRepository;
    use einkaufio_adapters::in_memory_identity::InMemoryIdentityProvider;
    use tower::ServiceExt;

    use super::*;
    use crate::auth::{AWS_REGION_ENV, COGNITO_APP_CLIENT_ID_ENV, COGNITO_USER_POOL_ID_ENV};
    use crate::config::{
        AWS_ACCESS_KEY_ID_ENV, AWS_SECRET_ACCESS_KEY_ENV, RATE_LIMIT_CAPACITY_ENV, TABLE_NAME_ENV,
    };
    use crate::cors::CORS_ALLOWED_ORIGINS_ENV;
    use crate::http::PUBLIC_APP_BASE_URL_ENV;

    const WEB: &str = "https://d111111abcdef8.cloudfront.net";

    fn config(extra: &[(&'static str, &str)]) -> RuntimeConfig {
        let mut vars: HashMap<&str, String> = HashMap::from([
            (AWS_REGION_ENV, "eu-central-1".to_owned()),
            (AWS_ACCESS_KEY_ID_ENV, "ASIAEXAMPLE".to_owned()),
            (AWS_SECRET_ACCESS_KEY_ENV, "secret".to_owned()),
            (TABLE_NAME_ENV, "einkaufio-dev-main".to_owned()),
            (
                COGNITO_USER_POOL_ID_ENV,
                "eu-central-1_AbCdEf123".to_owned(),
            ),
            (COGNITO_APP_CLIENT_ID_ENV, "client123".to_owned()),
            (CORS_ALLOWED_ORIGINS_ENV, WEB.to_owned()),
            (PUBLIC_APP_BASE_URL_ENV, WEB.to_owned()),
        ]);
        for (name, value) in extra {
            vars.insert(name, (*value).to_owned());
        }
        RuntimeConfig::from_lookup(|name| vars.get(name).cloned()).unwrap()
    }

    fn app() -> Router {
        compose(
            &config(&[]),
            Arc::new(InMemoryRepository::new()),
            Arc::new(InMemoryIdentityProvider::new()),
        )
        .unwrap()
    }

    async fn send(app: Router, request: Request<Body>) -> (StatusCode, header::HeaderMap, String) {
        let response = app.oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, headers, String::from_utf8_lossy(&body).into_owned())
    }

    #[tokio::test]
    async fn health_is_public_and_readable_from_the_web_origin() {
        let (status, headers, body) = send(
            app(),
            Request::get("/health")
                .header(header::ORIGIN, WEB)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, r#"{"status":"ok"}"#);
        assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_ORIGIN], WEB);
    }

    #[tokio::test]
    async fn protected_routes_require_a_token_because_a_verifier_is_wired() {
        // Without a verifier the router would answer 503; the composed app must answer 401.
        for authorization in [None, Some("Bearer not-a-jwt"), Some("Basic abc")] {
            let mut request = Request::get("/api/lists").header(header::ORIGIN, WEB);
            if let Some(value) = authorization {
                request = request.header(header::AUTHORIZATION, value);
            }
            let (status, headers, _) = send(app(), request.body(Body::empty()).unwrap()).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{authorization:?}");
            assert_eq!(headers[header::WWW_AUTHENTICATE], "Bearer");
            assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_ORIGIN], WEB);
        }
    }

    #[tokio::test]
    async fn preflight_is_answered_before_authentication() {
        let (status, headers, _) = send(
            app(),
            Request::builder()
                .method(Method::OPTIONS)
                .uri("/api/lists")
                .header(header::ORIGIN, WEB)
                .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
                .header(header::ACCESS_CONTROL_REQUEST_HEADERS, "authorization")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_ORIGIN], WEB);
    }

    #[tokio::test]
    async fn foreign_origins_are_not_granted_but_requests_still_need_a_token() {
        let (status, headers, _) = send(
            app(),
            Request::get("/api/lists")
                .header(header::ORIGIN, "https://evil.example.test")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert!(headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
    }

    #[test]
    fn configured_throttling_is_accepted() {
        let config = config(&[(RATE_LIMIT_CAPACITY_ENV, "5")]);
        assert!(
            compose(
                &config,
                Arc::new(InMemoryRepository::new()),
                Arc::new(InMemoryIdentityProvider::new()),
            )
            .is_ok()
        );
    }

    #[test]
    fn startup_errors_name_the_problem_without_values() {
        assert_eq!(
            StartupError::Config(ConfigError::Missing(TABLE_NAME_ENV)).to_string(),
            "configuration error: environment variable TABLE_NAME is not set"
        );
    }
}
