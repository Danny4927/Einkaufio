//! AWS Lambda entry point of the Einkaufio API (roadmap A4, ADR 021).
//!
//! Built with `--features lambda` for `aarch64-unknown-linux-gnu` and deployed as the
//! `bootstrap` executable of the `provided.al2023` runtime (`make lambda-build`). Invoked
//! through a Lambda Function URL (API Gateway HTTP API v2 payload).
//!
//! Startup reads and validates the whole configuration, builds the DynamoDB and Cognito
//! clients and the application router, and only then enters the runtime loop. Any
//! configuration error ends the process with a non-zero status before the first request
//! (fail closed); Lambda reports it as an init error and retries the cold start.

use std::process::ExitCode;
use std::sync::Arc;

use einkaufio_adapters::aws_https::https_client;
use einkaufio_adapters::cognito::{CognitoIdentityProvider, UserPoolId, sdk as cognito_sdk};
use einkaufio_adapters::dynamodb::sdk::config::{BehaviorVersion, Credentials, Region};
use einkaufio_adapters::dynamodb::{DynamoDbRepository, TableName, sdk};
use einkaufio_api::auth::COGNITO_USER_POOL_ID_ENV;
use einkaufio_api::composition::{StartupError, compose};
use einkaufio_api::config::{
    ConfigError, RuntimeConfig, TABLE_NAME_ENV, check_lambda_runtime_environment,
};

/// Static session credentials of the execution role (ADR 021), shared by both SDK clients.
fn credentials(config: &RuntimeConfig) -> Credentials {
    Credentials::new(
        config.aws_credentials.access_key_id.clone(),
        config.aws_credentials.secret_access_key.clone(),
        config.aws_credentials.session_token.clone(),
        None,
        "lambda-execution-role",
    )
}

fn repository(config: &RuntimeConfig) -> Result<DynamoDbRepository, StartupError> {
    let table = TableName::try_new(config.table_name.clone())
        .map_err(|_| StartupError::Config(ConfigError::Invalid(TABLE_NAME_ENV)))?;
    let sdk_config = sdk::Config::builder()
        .behavior_version(BehaviorVersion::latest())
        .region(Region::new(config.aws_region.clone()))
        .credentials_provider(credentials(config))
        .http_client(https_client())
        .build();
    Ok(DynamoDbRepository::new(
        sdk::Client::from_conf(sdk_config),
        table,
    ))
}

fn identity_provider(config: &RuntimeConfig) -> Result<CognitoIdentityProvider, StartupError> {
    let user_pool_id = UserPoolId::try_new(config.cognito_user_pool_id.clone())
        .map_err(|_| StartupError::Config(ConfigError::Invalid(COGNITO_USER_POOL_ID_ENV)))?;
    let sdk_config = cognito_sdk::Config::builder()
        .behavior_version(cognito_sdk::config::BehaviorVersion::latest())
        .region(cognito_sdk::config::Region::new(config.aws_region.clone()))
        .credentials_provider(credentials(config))
        .http_client(https_client())
        .build();
    Ok(CognitoIdentityProvider::new(
        cognito_sdk::Client::from_conf(sdk_config),
        user_pool_id,
    ))
}

fn startup() -> Result<axum::Router, StartupError> {
    check_lambda_runtime_environment(|name| std::env::var(name).ok())?;
    let config = RuntimeConfig::from_env()?;
    let repository = repository(&config)?;
    let identity = identity_provider(&config)?;
    compose(&config, Arc::new(repository), Arc::new(identity))
}

/// One JSON log line (the function's log format is JSON). `message` must never contain
/// request data, tokens or configuration values.
fn log_error(message: &str) {
    let escaped: String = message
        .chars()
        .flat_map(|c| match c {
            '"' => vec!['\\', '"'],
            '\\' => vec!['\\', '\\'],
            c if c.is_control() => vec![' '],
            c => vec![c],
        })
        .collect();
    eprintln!(r#"{{"level":"ERROR","message":"{escaped}"}}"#);
}

#[tokio::main]
async fn main() -> ExitCode {
    let app = match startup() {
        Ok(app) => app,
        Err(error) => {
            log_error(&format!("einkaufio-api startup aborted: {error}"));
            return ExitCode::FAILURE;
        }
    };
    match lambda_http::run(app).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => {
            // The runtime error may describe an invocation; keep it out of the logs.
            log_error("einkaufio-api Lambda runtime loop ended with an error");
            ExitCode::FAILURE
        }
    }
}
