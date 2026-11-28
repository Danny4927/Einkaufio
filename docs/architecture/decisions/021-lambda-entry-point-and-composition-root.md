# ADR 021: Lambda entry point, composition root and API-owned CORS

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 001 (serverless), ADR 002 (Cognito), ADR 014 (async ports), ADR 016 (throttling), ADR 017/018 (invitation ports and URLs), ADR 019 (DynamoDB adapter)

## Context

Roadmap A4 needs a deployable Lambda binary that wires the HTTP adapter to the DynamoDB adapter, Cognito verification, identifier and token generators and the per-principal limiter, and that never serves requests with a partial configuration. The web client calls the Lambda Function URL cross-origin from the CloudFront origin, so CORS must allow exactly that origin. The Function URL can answer CORS itself, but then the policy lives only in Terraform, is not covered by Rust tests, and preflights never reach the function.

## Decision

- **Binary.** `einkaufio-api` (`backend/crates/api/src/main.rs`) behind the cargo feature `lambda` (`lambda_http` 1.3 with only the API Gateway v2 payload, the DynamoDB adapter, tokio's multi-threaded runtime). Default workspace builds and tests compile neither the runtime nor the AWS SDK; `make lint` runs Clippy with the feature.
- **Configuration** (`api::config::RuntimeConfig`): read once at startup from trusted environment variables: `AWS_REGION` and the execution-role session credentials (Lambda runtime), `TABLE_NAME`, `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, `CORS_ALLOWED_ORIGINS`, `PUBLIC_APP_BASE_URL`, optional `RATE_LIMIT_CAPACITY`/`RATE_LIMIT_REFILL_PER_SECOND` (bounded). The Lambda runtime variables are checked first, because `lambda_runtime` panics without them. Any missing or invalid value ends the process with exit status 1 and one JSON log line naming the variable, never its value (fail closed; Lambda reports an init error). The lookup is injectable, so every rule is unit-tested without mutating the process environment.
- **Composition** (`api::composition::compose`): generic over the repository; builds `RandomIdGenerator` (adapters, version 4 UUIDs as the contract's `format: uuid` requires, empty string on CSPRNG failure, which every use case rejects), `SecureInvitationTokenGenerator`, `Sha256InvitationTokenHasher`, `SystemClock`, `TokenBucketRateLimiter`, `HouseholdServices` with the validated `PUBLIC_APP_BASE_URL`, and `ApiState::from_cognito_config`. `from_cognito_env` remains and delegates to the same constructor; the composition root uses the config-based variant so Cognito settings are validated with the rest of the configuration. The binary only adds the SDK client (region, static session credentials, `dynamodb::https_client()`) and `lambda_http::run`.
- **CORS in the API** (`api::cors`): exact origins only, lowercase `https://host[:port]` (plain HTTP only for loopback), at most ten, no wildcard, no credentials; methods GET/POST/PUT/PATCH/DELETE; request headers `authorization`, `content-type`; exposes `retry-after`; preflight cache 600 s. The layer wraps the whole router, so preflights are answered before authentication and 401/403/429/503 responses are readable by the web client. The Function URL has no `cors` block, so there is exactly one CORS policy. Terraform passes the same origin list it uses for Cognito callback URLs.
- **Packaging.** `make lambda-build` cross-compiles for `aarch64-unknown-linux-gnu` with `cargo-zigbuild` (zig from the `ziglang` Python package) and packages `bootstrap` into a deterministic zip (`scripts/package_lambda.py`: fixed timestamp, mode 0755, SHA-256 manifest), so identical binaries give an identical `source_code_hash`. The release profile strips symbols and uses thin LTO.

## Consequences

- The function cannot start with a wrong region/pool pairing, a wildcard or malformed origin, an HTTP invitation base URL or an invalid table name.
- Session credentials are read once. That matches the SDK's environment provider inside Lambda, where they do not change during an execution environment's lifetime.
- CORS behaviour is covered by Rust tests (allowed, foreign and look-alike origins, preflight before auth, headers on errors) and by the deployed smoke test.
- The Function URL needs two resource-policy statements (`lambda:InvokeFunctionUrl` with `AuthType NONE`, and `lambda:InvokeFunction` restricted to Function URL invocations); `modules/lambda_api` declares both.
- Startup was verified against a local mock of the Lambda Runtime API (health 200, protected route 401 with `WWW-Authenticate: Bearer`, preflight granted only to the configured origin). A real cold start in AWS is still unobserved (roadmap A8).
