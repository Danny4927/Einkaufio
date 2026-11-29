//! Runtime configuration of the Lambda composition root (roadmap A4, ADR 021).
//!
//! Every value comes from trusted deployment configuration (environment variables set by
//! Terraform, `modules/lambda_api`, and the Lambda runtime). The whole configuration is read
//! and validated once at startup; any error aborts startup, so the function never serves
//! requests with a partial or permissive configuration (fail closed).
//!
//! Errors name the offending variable but never echo its value: some variables (the AWS
//! session credentials) are secrets.

use std::fmt;

use einkaufio_adapters::token_bucket::TokenBucketRateLimiter;

use crate::auth::{
    AWS_REGION_ENV, COGNITO_APP_CLIENT_ID_ENV, COGNITO_USER_POOL_ID_ENV, CognitoConfig,
};
use crate::cors::{AllowedOrigins, CORS_ALLOWED_ORIGINS_ENV};
use crate::http::{InvitationBaseUrl, PUBLIC_APP_BASE_URL_ENV};

/// Name of the DynamoDB application table (`modules/dynamodb_table`).
pub const TABLE_NAME_ENV: &str = "TABLE_NAME";
/// Optional token-bucket burst size per principal (ADR 016).
pub const RATE_LIMIT_CAPACITY_ENV: &str = "RATE_LIMIT_CAPACITY";
/// Optional token-bucket refill rate per principal and second (ADR 016).
pub const RATE_LIMIT_REFILL_PER_SECOND_ENV: &str = "RATE_LIMIT_REFILL_PER_SECOND";
/// Session credentials of the execution role, set by the Lambda runtime.
pub const AWS_ACCESS_KEY_ID_ENV: &str = "AWS_ACCESS_KEY_ID";
pub const AWS_SECRET_ACCESS_KEY_ENV: &str = "AWS_SECRET_ACCESS_KEY";
pub const AWS_SESSION_TOKEN_ENV: &str = "AWS_SESSION_TOKEN";

/// Variables the Lambda runtime client requires (`lambda_runtime::Config::from_env` panics
/// without them); checked up front so that a missing one aborts startup with a clear error.
pub const LAMBDA_RUNTIME_ENV: [&str; 4] = [
    "AWS_LAMBDA_RUNTIME_API",
    "AWS_LAMBDA_FUNCTION_NAME",
    "AWS_LAMBDA_FUNCTION_VERSION",
    "AWS_LAMBDA_FUNCTION_MEMORY_SIZE",
];

/// Upper bounds for the throttling settings; larger values indicate a misconfiguration.
pub const MAX_RATE_LIMIT_CAPACITY: u32 = 10_000;
pub const MAX_RATE_LIMIT_REFILL_PER_SECOND: u32 = 1_000;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ConfigError {
    Missing(&'static str),
    Invalid(&'static str),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing(name) => write!(formatter, "environment variable {name} is not set"),
            Self::Invalid(name) => write!(formatter, "environment variable {name} is invalid"),
        }
    }
}

impl std::error::Error for ConfigError {}

/// Per-principal throttling budget.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RateLimitSettings {
    pub capacity: u32,
    pub refill_per_second: u32,
}

impl Default for RateLimitSettings {
    fn default() -> Self {
        Self {
            capacity: TokenBucketRateLimiter::DEFAULT_CAPACITY,
            refill_per_second: TokenBucketRateLimiter::DEFAULT_REFILL_PER_SECOND,
        }
    }
}

/// Session credentials of the Lambda execution role. They are static for the lifetime of an
/// execution environment, which is exactly how the SDK's environment provider treats them.
#[derive(Clone, Eq, PartialEq)]
pub struct AwsCredentials {
    pub access_key_id: String,
    pub secret_access_key: String,
    pub session_token: Option<String>,
}

impl fmt::Debug for AwsCredentials {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("AwsCredentials(<redacted>)")
    }
}

/// The validated configuration of one API instance.
#[derive(Clone, Debug)]
pub struct RuntimeConfig {
    pub aws_region: String,
    pub aws_credentials: AwsCredentials,
    pub table_name: String,
    /// The user pool the access tokens come from; account deletion removes the caller's user
    /// from it (ADR 024). Consistent with `cognito` (same region prefix).
    pub cognito_user_pool_id: String,
    pub cognito: CognitoConfig,
    pub cors_origins: AllowedOrigins,
    pub invitation_base_url: InvitationBaseUrl,
    pub rate_limit: RateLimitSettings,
}

impl RuntimeConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// Reads every variable through `lookup`; values are trimmed and empty values count as
    /// missing.
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let read = |name: &str| -> Option<String> {
            lookup(name)
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let required = |name: &'static str| read(name).ok_or(ConfigError::Missing(name));

        let aws_region = required(AWS_REGION_ENV)?;
        let aws_credentials = AwsCredentials {
            access_key_id: required(AWS_ACCESS_KEY_ID_ENV)?,
            secret_access_key: required(AWS_SECRET_ACCESS_KEY_ENV)?,
            session_token: read(AWS_SESSION_TOKEN_ENV),
        };

        let table_name = required(TABLE_NAME_ENV)?;

        // Report a missing Cognito variable by name; `CognitoConfig` then checks consistency
        // (the pool id's region prefix must equal the function's region).
        let cognito_user_pool_id = required(COGNITO_USER_POOL_ID_ENV)?;
        required(COGNITO_APP_CLIENT_ID_ENV)?;
        let cognito = CognitoConfig::from_lookup(read)
            .map_err(|_| ConfigError::Invalid(COGNITO_USER_POOL_ID_ENV))?;

        let cors_origins = AllowedOrigins::parse_list(&required(CORS_ALLOWED_ORIGINS_ENV)?)
            .map_err(|_| ConfigError::Invalid(CORS_ALLOWED_ORIGINS_ENV))?;

        let invitation_base_url = InvitationBaseUrl::try_new(&required(PUBLIC_APP_BASE_URL_ENV)?)
            .map_err(|_| ConfigError::Invalid(PUBLIC_APP_BASE_URL_ENV))?;

        let defaults = RateLimitSettings::default();
        let rate_limit = RateLimitSettings {
            capacity: optional_bounded(
                read(RATE_LIMIT_CAPACITY_ENV),
                RATE_LIMIT_CAPACITY_ENV,
                defaults.capacity,
                MAX_RATE_LIMIT_CAPACITY,
            )?,
            refill_per_second: optional_bounded(
                read(RATE_LIMIT_REFILL_PER_SECOND_ENV),
                RATE_LIMIT_REFILL_PER_SECOND_ENV,
                defaults.refill_per_second,
                MAX_RATE_LIMIT_REFILL_PER_SECOND,
            )?,
        };

        Ok(Self {
            aws_region,
            aws_credentials,
            table_name,
            cognito_user_pool_id,
            cognito,
            cors_origins,
            invitation_base_url,
            rate_limit,
        })
    }
}

/// Fails unless the process runs inside the Lambda runtime environment.
pub fn check_lambda_runtime_environment(
    lookup: impl Fn(&str) -> Option<String>,
) -> Result<(), ConfigError> {
    for name in LAMBDA_RUNTIME_ENV {
        let value = lookup(name).filter(|value| !value.trim().is_empty());
        let Some(value) = value else {
            return Err(ConfigError::Missing(name));
        };
        if name == "AWS_LAMBDA_FUNCTION_MEMORY_SIZE" && value.trim().parse::<i32>().is_err() {
            return Err(ConfigError::Invalid(name));
        }
    }
    Ok(())
}

fn optional_bounded(
    value: Option<String>,
    name: &'static str,
    default: u32,
    max: u32,
) -> Result<u32, ConfigError> {
    match value {
        None => Ok(default),
        Some(value) => match value.parse::<u32>() {
            Ok(parsed) if (1..=max).contains(&parsed) => Ok(parsed),
            _ => Err(ConfigError::Invalid(name)),
        },
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    const SECRET: &str = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

    fn valid() -> HashMap<&'static str, String> {
        HashMap::from([
            (AWS_REGION_ENV, "eu-central-1".to_owned()),
            (AWS_ACCESS_KEY_ID_ENV, "ASIAEXAMPLE".to_owned()),
            (AWS_SECRET_ACCESS_KEY_ENV, SECRET.to_owned()),
            (AWS_SESSION_TOKEN_ENV, "session-token".to_owned()),
            (TABLE_NAME_ENV, "einkaufio-dev-main".to_owned()),
            (
                COGNITO_USER_POOL_ID_ENV,
                "eu-central-1_AbCdEf123".to_owned(),
            ),
            (COGNITO_APP_CLIENT_ID_ENV, "client123".to_owned()),
            (
                CORS_ALLOWED_ORIGINS_ENV,
                "https://d111111abcdef8.cloudfront.net,http://localhost:4200".to_owned(),
            ),
            (
                PUBLIC_APP_BASE_URL_ENV,
                "https://d111111abcdef8.cloudfront.net".to_owned(),
            ),
        ])
    }

    fn load(vars: &HashMap<&'static str, String>) -> Result<RuntimeConfig, ConfigError> {
        RuntimeConfig::from_lookup(|name| vars.get(name).cloned())
    }

    #[test]
    fn reads_a_complete_configuration_with_default_throttling() {
        let config = load(&valid()).unwrap();
        assert_eq!(config.aws_region, "eu-central-1");
        assert_eq!(config.table_name, "einkaufio-dev-main");
        assert_eq!(config.cognito_user_pool_id, "eu-central-1_AbCdEf123");
        assert_eq!(
            config.cognito.issuer,
            "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_AbCdEf123"
        );
        assert_eq!(config.cognito.app_client_id, "client123");
        assert_eq!(config.cors_origins.as_slice().len(), 2);
        assert_eq!(
            config.invitation_base_url.as_str(),
            "https://d111111abcdef8.cloudfront.net"
        );
        assert_eq!(config.rate_limit, RateLimitSettings::default());
        assert_eq!(
            config.aws_credentials.session_token.as_deref(),
            Some("session-token")
        );
    }

    #[test]
    fn every_required_variable_aborts_startup_when_missing_or_blank() {
        for name in [
            AWS_REGION_ENV,
            AWS_ACCESS_KEY_ID_ENV,
            AWS_SECRET_ACCESS_KEY_ENV,
            TABLE_NAME_ENV,
            COGNITO_USER_POOL_ID_ENV,
            COGNITO_APP_CLIENT_ID_ENV,
            CORS_ALLOWED_ORIGINS_ENV,
            PUBLIC_APP_BASE_URL_ENV,
        ] {
            let mut vars = valid();
            vars.remove(name);
            assert_eq!(load(&vars).unwrap_err(), ConfigError::Missing(name));
            vars.insert(name, "   ".to_owned());
            assert_eq!(load(&vars).unwrap_err(), ConfigError::Missing(name));
        }
    }

    #[test]
    fn the_session_token_is_optional() {
        let mut vars = valid();
        vars.remove(AWS_SESSION_TOKEN_ENV);
        assert_eq!(load(&vars).unwrap().aws_credentials.session_token, None);
    }

    #[test]
    fn invalid_values_abort_startup() {
        for (name, value, expected) in [
            // Pool in another region than the function: tokens would be verified against the
            // wrong issuer.
            (
                COGNITO_USER_POOL_ID_ENV,
                "us-east-1_AbCdEf123",
                COGNITO_USER_POOL_ID_ENV,
            ),
            (CORS_ALLOWED_ORIGINS_ENV, "*", CORS_ALLOWED_ORIGINS_ENV),
            (
                CORS_ALLOWED_ORIGINS_ENV,
                "https://app.example.test/",
                CORS_ALLOWED_ORIGINS_ENV,
            ),
            (
                PUBLIC_APP_BASE_URL_ENV,
                "http://app.example.test",
                PUBLIC_APP_BASE_URL_ENV,
            ),
            (RATE_LIMIT_CAPACITY_ENV, "0", RATE_LIMIT_CAPACITY_ENV),
            (RATE_LIMIT_CAPACITY_ENV, "ten", RATE_LIMIT_CAPACITY_ENV),
            (RATE_LIMIT_CAPACITY_ENV, "10001", RATE_LIMIT_CAPACITY_ENV),
            (
                RATE_LIMIT_REFILL_PER_SECOND_ENV,
                "-1",
                RATE_LIMIT_REFILL_PER_SECOND_ENV,
            ),
            (
                RATE_LIMIT_REFILL_PER_SECOND_ENV,
                "1001",
                RATE_LIMIT_REFILL_PER_SECOND_ENV,
            ),
        ] {
            let mut vars = valid();
            vars.insert(name, value.to_owned());
            assert_eq!(
                load(&vars).unwrap_err(),
                ConfigError::Invalid(expected),
                "{name}={value}"
            );
        }
    }

    #[test]
    fn explicit_throttling_settings_are_used() {
        let mut vars = valid();
        vars.insert(RATE_LIMIT_CAPACITY_ENV, "120".to_owned());
        vars.insert(RATE_LIMIT_REFILL_PER_SECOND_ENV, " 20 ".to_owned());
        assert_eq!(
            load(&vars).unwrap().rate_limit,
            RateLimitSettings {
                capacity: 120,
                refill_per_second: 20
            }
        );
    }

    #[test]
    fn the_lambda_runtime_environment_is_required() {
        let runtime = HashMap::from([
            ("AWS_LAMBDA_RUNTIME_API", "127.0.0.1:9001"),
            ("AWS_LAMBDA_FUNCTION_NAME", "einkaufio-dev-api"),
            ("AWS_LAMBDA_FUNCTION_VERSION", "$LATEST"),
            ("AWS_LAMBDA_FUNCTION_MEMORY_SIZE", "256"),
        ]);
        let check = |vars: &HashMap<&str, &str>| {
            check_lambda_runtime_environment(|name| vars.get(name).map(|v| (*v).to_owned()))
        };
        assert_eq!(check(&runtime), Ok(()));
        for name in LAMBDA_RUNTIME_ENV {
            let mut vars = runtime.clone();
            vars.remove(name);
            assert_eq!(check(&vars), Err(ConfigError::Missing(name)));
        }
        let mut vars = runtime.clone();
        vars.insert("AWS_LAMBDA_FUNCTION_MEMORY_SIZE", "lots");
        assert_eq!(
            check(&vars),
            Err(ConfigError::Invalid("AWS_LAMBDA_FUNCTION_MEMORY_SIZE"))
        );
    }

    #[test]
    fn errors_and_debug_output_never_contain_secret_values() {
        let config = load(&valid()).unwrap();
        let debug = format!("{config:?}");
        assert!(!debug.contains(SECRET), "{debug}");
        assert!(!debug.contains("session-token"), "{debug}");

        let mut vars = valid();
        vars.insert(PUBLIC_APP_BASE_URL_ENV, format!("http://{SECRET}"));
        let message = load(&vars).unwrap_err().to_string();
        assert_eq!(
            message,
            "environment variable PUBLIC_APP_BASE_URL is invalid"
        );
    }
}
