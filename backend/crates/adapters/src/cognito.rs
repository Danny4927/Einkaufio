//! Cognito identity adapter (roadmap D2, ADR 024).
//!
//! Deletes the principal's user from the user pool with `AdminDeleteUser`, authorized by the
//! Lambda execution role (`cognito-idp:AdminDeleteUser` on this pool only). The `Username`
//! parameter is the verified access-token `sub`: Cognito accepts the `sub` of a local user
//! as the user name, and this pool has only local users (no federated identity providers)
//! and signs in with the e-mail alias, whose generated user names are the `sub` as well. No
//! lookup (`ListUsers`) is needed, so the role cannot enumerate the pool.
//!
//! `UserNotFoundException` is `NotFound` (an already deleted user). Every other failure —
//! throttling, an outage, a missing permission or a wrong pool — is `Unavailable`, so the
//! account deletion fails closed and the client may retry. Neither the subject nor the SDK
//! error is logged here; the SDK redacts `Username` in its own `Debug` output.

use std::fmt;

use einkaufio_application::{IdentityAccountDeleter, IdentityDeletion, IdentityProviderError};
use einkaufio_domain::UserId;

/// The AWS SDK for Cognito user pools, re-exported so that the composition root builds the
/// client with exactly the SDK version this adapter was compiled against.
pub use aws_sdk_cognitoidentityprovider as sdk;

use sdk::operation::admin_delete_user::AdminDeleteUserError;

/// A validated Cognito user pool id (`<region>_<id>`, at most 55 characters).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UserPoolId(String);

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvalidUserPoolId;

impl UserPoolId {
    pub fn try_new(value: impl Into<String>) -> Result<Self, InvalidUserPoolId> {
        let value = value.into();
        let valid = value.len() <= 55
            && value.split_once('_').is_some_and(|(region, id)| {
                !region.is_empty()
                    && region
                        .chars()
                        .all(|character| character.is_ascii_alphanumeric() || character == '-')
                    && !id.is_empty()
                    && id
                        .chars()
                        .all(|character| character.is_ascii_alphanumeric())
            });
        if valid {
            Ok(Self(value))
        } else {
            Err(InvalidUserPoolId)
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Implements [`IdentityAccountDeleter`] against one Cognito user pool.
pub struct CognitoIdentityProvider {
    client: sdk::Client,
    user_pool_id: UserPoolId,
}

impl CognitoIdentityProvider {
    /// Wraps a configured client (region, execution-role credentials and
    /// `aws_https::https_client()`).
    pub fn new(client: sdk::Client, user_pool_id: UserPoolId) -> Self {
        Self {
            client,
            user_pool_id,
        }
    }
}

impl fmt::Debug for CognitoIdentityProvider {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("CognitoIdentityProvider")
    }
}

impl IdentityAccountDeleter for CognitoIdentityProvider {
    fn delete_identity<'a>(&'a self, principal: &'a UserId) -> IdentityDeletion<'a> {
        Box::pin(async move {
            self.client
                .admin_delete_user()
                .user_pool_id(self.user_pool_id.as_str())
                .username(principal.as_str())
                .send()
                .await
                .map(|_| ())
                .map_err(|error| classify(error.as_service_error()))
        })
    }
}

/// `NotFound` only for a user that does not exist; everything else, including transport
/// failures without a service error, fails closed as `Unavailable`.
fn classify(error: Option<&AdminDeleteUserError>) -> IdentityProviderError {
    match error {
        Some(error) if error.is_user_not_found_exception() => IdentityProviderError::NotFound,
        _ => IdentityProviderError::Unavailable,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use aws_smithy_runtime_api::client::http::{
        HttpConnector, HttpConnectorFuture, SharedHttpConnector, http_client_fn,
    };
    use aws_smithy_runtime_api::client::orchestrator::{HttpRequest, HttpResponse};
    use aws_smithy_runtime_api::http::StatusCode;
    use aws_smithy_types::body::SdkBody;
    use sdk::config::retry::RetryConfig;
    use sdk::config::{BehaviorVersion, Credentials, Region};

    use super::*;

    const POOL: &str = "eu-central-1_AbCdEf123";
    const SUBJECT: &str = "3f6c2a0e-7b1d-4c55-9d8e-0123456789ab";

    /// `X-Amz-Target` header and body of every request sent.
    type Requests = Arc<Mutex<Vec<(Option<String>, String)>>>;

    /// Answers every request with one canned response and records what was sent.
    #[derive(Debug)]
    struct Canned {
        status: u16,
        body: &'static str,
        requests: Requests,
    }

    impl HttpConnector for Canned {
        fn call(&self, request: HttpRequest) -> HttpConnectorFuture {
            let target = request.headers().get("x-amz-target").map(str::to_owned);
            let body = String::from_utf8_lossy(request.body().bytes().unwrap_or_default());
            self.requests
                .lock()
                .unwrap()
                .push((target, body.into_owned()));
            let response = HttpResponse::new(
                StatusCode::try_from(self.status).unwrap(),
                SdkBody::from(self.body),
            );
            HttpConnectorFuture::ready(Ok(response))
        }
    }

    fn provider(status: u16, body: &'static str) -> (CognitoIdentityProvider, Requests) {
        let requests = Requests::default();
        let connector = SharedHttpConnector::new(Canned {
            status,
            body,
            requests: requests.clone(),
        });
        let config = sdk::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new("eu-central-1"))
            .credentials_provider(Credentials::new(
                "AKIDEXAMPLE",
                "secret",
                None,
                None,
                "test",
            ))
            .retry_config(RetryConfig::disabled())
            .http_client(http_client_fn(move |_, _| connector.clone()))
            .build();
        let provider = CognitoIdentityProvider::new(
            sdk::Client::from_conf(config),
            UserPoolId::try_new(POOL).unwrap(),
        );
        (provider, requests)
    }

    fn subject() -> UserId {
        UserId::try_new(SUBJECT).unwrap()
    }

    #[tokio::test]
    async fn deletes_the_user_named_by_the_verified_subject_in_the_configured_pool() {
        let (provider, requests) = provider(200, "{}");
        assert_eq!(provider.delete_identity(&subject()).await, Ok(()));

        let requests = requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        let (target, body) = &requests[0];
        assert_eq!(
            target.as_deref(),
            Some("AWSCognitoIdentityProviderService.AdminDeleteUser")
        );
        let expected = format!(r#""UserPoolId":"{POOL}""#);
        assert!(body.contains(&expected), "{body}");
        let expected = format!(r#""Username":"{SUBJECT}""#);
        assert!(body.contains(&expected), "{body}");
    }

    #[tokio::test]
    async fn an_unknown_user_is_not_found() {
        let (provider, _) = provider(
            400,
            r#"{"__type":"UserNotFoundException","message":"User does not exist."}"#,
        );
        assert_eq!(
            provider.delete_identity(&subject()).await,
            Err(IdentityProviderError::NotFound)
        );
    }

    #[tokio::test]
    async fn every_other_failure_fails_closed() {
        for (status, body) in [
            (
                400,
                r#"{"__type":"TooManyRequestsException","message":"x"}"#,
            ),
            (400, r#"{"__type":"NotAuthorizedException","message":"x"}"#),
            (
                400,
                r#"{"__type":"ResourceNotFoundException","message":"x"}"#,
            ),
            (400, r#"{"__type":"AccessDeniedException","message":"x"}"#),
            (500, r#"{"__type":"InternalErrorException","message":"x"}"#),
            (503, "not json"),
        ] {
            let (provider, _) = provider(status, body);
            assert_eq!(
                provider.delete_identity(&subject()).await,
                Err(IdentityProviderError::Unavailable),
                "{status} {body}"
            );
        }
    }

    #[test]
    fn transport_failures_without_a_service_error_are_unavailable() {
        assert_eq!(classify(None), IdentityProviderError::Unavailable);
    }

    #[test]
    fn user_pool_ids_are_validated() {
        assert!(UserPoolId::try_new(POOL).is_ok());
        assert!(UserPoolId::try_new("us-gov-west-1_Abc9").is_ok());
        for invalid in [
            "",
            "eu-central-1",
            "_AbCdEf123",
            "eu-central-1_",
            "eu-central-1_Ab/Cd",
            "eu central-1_Abc",
        ] {
            assert_eq!(
                UserPoolId::try_new(invalid),
                Err(InvalidUserPoolId),
                "{invalid}"
            );
        }
        assert!(UserPoolId::try_new(format!("eu-central-1_{}", "a".repeat(50))).is_err());
    }

    #[test]
    fn debug_output_names_no_configuration() {
        let (provider, _) = provider(200, "{}");
        assert_eq!(format!("{provider:?}"), "CognitoIdentityProvider");
    }
}
