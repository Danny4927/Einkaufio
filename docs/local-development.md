# Local development

This guide describes how to prepare a workstation, run the repository checks and configure local environment values. The verification targets are defined in the root `Makefile`; CI runs the same targets (`.github/workflows/ci.yml`).

## Prerequisites

| Tool | Version / notes | Used by |
|---|---|---|
| Git | Recent version | Repository, pre-commit hook |
| Rust | Stable toolchain with `rustfmt` and `clippy` components | `make fmt`, `make lint`, `make test*` |
| cargo-deny | `cargo install cargo-deny --locked`; use the version pinned in CI | `make deny` |
| Python | 3.12 or newer | `make architecture`, `make agent-config-check` |
| yamllint | 1.35.1 (`python -m pip install yamllint==1.35.1`) | `make yaml-lint`, `make ci-contracts` |
| Terraform | 1.10.5 or newer | `make terraform-fmt`, `make terraform-validate` |
| Node.js and npm | Node 24.15.0 (see `apps/web/.nvmrc`); npm pinned to 10.9.2 in CI | `make web-*`, `make openapi-lint` |
| jq, ShellCheck | Optional locally; installed in CI | `make agent-config-check` |
| DynamoDB Local | Docker image `amazon/dynamodb-local:3.3.2` (as in CI) or the AWS-provided JAR with Java 17+ | `make test-dynamodb` |
| Checkov | 3.2.469 (`uv tool install checkov==3.2.469`); part of `make ci-terraform` | `make terraform-scan` |
| cargo-zigbuild + zig | `cargo install cargo-zigbuild --version 0.24.1 --locked`, `python -m pip install ziglang==0.14.1`, `rustup target add aarch64-unknown-linux-gnu` | `make lambda-build` |
| oasdiff | v1.37.0 (`go install github.com/oasdiff/oasdiff@v1.37.0`, Go 1.26) | `make openapi-breaking`, `make ci-contracts` |
| cargo-mutants | 27.1.0 (`cargo install --locked cargo-mutants@27.1.0`) | `make mutants` |
| gitleaks | v8.30.1 (`go install github.com/zricethezav/gitleaks/v8@v8.30.1`) | `make secret-scan` |

`make web-e2e-setup` installs the Playwright Chromium browser without installing OS packages or requiring root. Playwright's system dependencies on Linux are not installed by that target; CI uses `npx playwright install --with-deps chromium`.

## Commands

Run all commands from the repository root.

### Backend (Rust)

| Command | What it does |
|---|---|
| `make fmt` | Checks Rust formatting (`cargo fmt --check`) |
| `make lint` | Runs Clippy over the workspace with `-D warnings`, plus the adapters crate with the `dynamodb` feature |
| `make test` / `make test-workspace` | Runs workspace tests |
| `make test-domain` | Runs the domain crate tests |
| `make test-application` | Runs the application crate tests |
| `make test-dynamodb` | Runs the DynamoDB adapter unit tests, the shared contract suite and race tests against `DYNAMODB_ENDPOINT`; fails when the variable is unset |
| `make mutants` | Mutation testing of the domain and application crates; fails on any missed mutant (report in `backend/target/mutants.out/`) |
| `make architecture` | Runs architecture boundary unit tests and `scripts/check_architecture.py` |
| `make deny` | Runs `cargo deny check` against `backend/Cargo.toml` using `backend/deny.toml` |
| `make ci-backend` | Format, lint, workspace tests, architecture checks and script tests |
| `make lambda-build` | Cross-compiles the Lambda binary for aarch64 and writes `backend/target/lambda/einkaufio-api/bootstrap.zip` plus `.sha256` (ADR 021) |
| `make scripts-test` | Unit tests of `scripts/smoke_test.py`, `package_lambda.py`, `plan_summary.py`, `openapi_version.py` |

### Repository checks

| Command | What it does |
|---|---|
| `make check` | Fast backend checks, architecture checks, Terraform formatting and YAML lint |
| `make verify` | Full local verification: backend, web, Terraform, contracts and agent configuration |
| `make terraform-fmt` | Checks Terraform formatting |
| `make terraform-validate` | Initializes each Terraform root without a backend and validates it |
| `make terraform-scan` | Runs Checkov over `infra/terraform` (also part of `make ci-terraform`) |
| `make yaml-lint` | Runs strict yamllint over the repository |
| `make openapi-lint` | Lints `contracts/openapi/openapi.yaml` with Redocly |
| `make openapi-breaking` | oasdiff breaking-change check against `OPENAPI_BASE_REF` (default `origin/main`); needs the ref fetched |
| `make ci-contracts` | YAML lint, OpenAPI lint and breaking-change check |
| `make secret-scan` | gitleaks over the git history with `.gitleaks.toml` |
| `make agent-config-check` | Validates Claude settings and hook behaviour |

### Web (Angular PWA)

Web dependencies are locked in `apps/web/package-lock.json`. Install them with `npm ci` from `apps/web`, or use the targets below.

| Command | What it does |
|---|---|
| `make web-install` | `npm ci --no-audit --no-fund` in `apps/web` |
| `make web-lint` | Runs `npm run lint` |
| `make web-test` | Runs unit tests (`npm test`) |
| `make web-build` | Builds the production bundle |
| `make web-e2e-setup` | Installs the Playwright Chromium browser |
| `make web-e2e` | Runs Playwright end-to-end tests |

## DynamoDB Local

The DynamoDB adapter (ADR 019) is tested against DynamoDB Local. Every test creates its own table, so one in-memory instance can serve repeated runs.

```bash
# Docker (same image as CI)
docker run --rm -p 8000:8000 amazon/dynamodb-local:3.3.2
# or the JAR from AWS (requires Java), extracted into a directory of your choice
java -Djava.library.path=./DynamoDBLocal_lib -jar DynamoDBLocal.jar -inMemory -port 8000

DYNAMODB_ENDPOINT=http://localhost:8000 make test-dynamodb
```

The tests use static dummy credentials and never contact AWS. Do not point `DYNAMODB_ENDPOINT` at a shared or production table: the tests create tables.

## Environment configuration

The backend reads its Cognito configuration from environment variables when it builds the token verifier (`backend/crates/api/src/auth.rs`, `CognitoConfig::from_env`):

| Variable | Required | Purpose |
|---|---|---|
| `AWS_REGION` | Yes | AWS region of the user pool, for example `eu-central-1` |
| `COGNITO_USER_POOL_ID` | Yes | User pool ID; must start with the region, for example `eu-central-1_EXAMPLE` |
| `COGNITO_APP_CLIENT_ID` | Yes | Cognito app client ID that issues the access tokens |

If any variable is missing, empty or inconsistent with the region, the backend fails closed with an unavailable authentication configuration. It does not fall back to permissive defaults.

The Lambda binary (`--features lambda`, ADR 021) additionally requires `TABLE_NAME`, `CORS_ALLOWED_ORIGINS` (comma-separated exact origins), `PUBLIC_APP_BASE_URL` (HTTPS), the execution-role credentials and the Lambda runtime variables, and accepts `RATE_LIMIT_CAPACITY` (1-10000) and `RATE_LIMIT_REFILL_PER_SECOND` (1-1000). Terraform (`modules/lambda_api`) sets them; a missing or invalid value aborts startup.

Rules for local configuration:

- Use placeholder or development-pool values only. Never commit real secrets, `.env` files or `*.tfvars` files; `.gitignore` excludes them.
- Do not embed Cognito app-client secrets in browser or Android code (see `docs/security.md`).
- Do not put access tokens, invitation secrets or full invite URLs into logs or shell history that you share.

## Troubleshooting

- A check that cannot run locally (for example `make deny` without network access to the advisory database) must be reported in the pull request with the reason and impact. Do not claim it passed.
- Terraform commands need the Terraform version listed above; newer or older versions may format or validate differently.
