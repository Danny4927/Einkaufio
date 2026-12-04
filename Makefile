SHELL := /bin/bash
WEB_DIR := apps/web
TERRAFORM_DIRS := $(shell find infra/terraform -type f -name '*.tf' -exec dirname {} \; | sort -u)
PLAYWRIGHT_INSTALL ?= npx playwright install chromium

.PHONY: check verify ci-backend ci-web ci-terraform fmt lint test test-domain test-application test-workspace test-dynamodb architecture scripts-test deny terraform-fmt terraform-validate terraform-scan web-install web-lint web-test web-build web-e2e web-e2e-setup agent-config-check yaml-lint openapi-lint openapi-breaking ci-contracts lambda-build secret-scan mutants

check: fmt lint test-workspace architecture scripts-test terraform-fmt yaml-lint
verify: ci-backend ci-web ci-terraform ci-contracts agent-config-check
ci-backend: fmt lint test-workspace architecture scripts-test
ci-web: web-install web-lint web-test
	cd $(WEB_DIR) && npm run build
	cd $(WEB_DIR) && $(PLAYWRIGHT_INSTALL)
	cd $(WEB_DIR) && npm run e2e
ci-terraform: terraform-fmt terraform-validate terraform-scan

fmt:
	cargo fmt --manifest-path backend/Cargo.toml --all -- --check
lint:
	cargo clippy --manifest-path backend/Cargo.toml --workspace --all-targets -- -D warnings
	cargo clippy --manifest-path backend/Cargo.toml -p einkaufio-adapters --all-targets --features dynamodb,cognito,test-support -- -D warnings
	cargo clippy --manifest-path backend/Cargo.toml -p einkaufio-api --all-targets --features lambda -- -D warnings
test: test-workspace
# The Cognito adapter's tests use a fake HTTP connector, so they need no AWS access (ADR 024).
test-workspace:
	cargo test --manifest-path backend/Cargo.toml --workspace
	cargo test --manifest-path backend/Cargo.toml -p einkaufio-adapters --features cognito --lib cognito
test-domain:
	cargo test --manifest-path backend/Cargo.toml -p einkaufio-domain
test-application:
	cargo test --manifest-path backend/Cargo.toml -p einkaufio-application
# Mutation testing of the pure domain and application crates (quality gate; not part of
# check/verify because it runs the test suites once per mutant). Needs cargo-mutants, e.g.
# `cargo install --locked cargo-mutants@27.1.0`; configuration in backend/.cargo/mutants.toml.
CARGO_MUTANTS ?= cargo mutants
MUTANTS_JOBS ?= 2
MUTANTS_OUT ?= backend/target
mutants:
	cd backend && $(CARGO_MUTANTS) -p einkaufio-domain -p einkaufio-application --jobs $(MUTANTS_JOBS) --output $(abspath $(MUTANTS_OUT))
# DynamoDB adapter unit tests plus the shared contract suite and race tests against DynamoDB
# Local (ADR 019). Fails instead of skipping when DYNAMODB_ENDPOINT is unset.
test-dynamodb:
	@test -n "$$DYNAMODB_ENDPOINT" || { echo "DYNAMODB_ENDPOINT is not set; start DynamoDB Local (docs/local-development.md), e.g. DYNAMODB_ENDPOINT=http://localhost:8000" >&2; exit 1; }
	cargo test --manifest-path backend/Cargo.toml -p einkaufio-adapters --features dynamodb,test-support
architecture:
	python3 -m unittest discover -s tests/architecture -p 'test_*.py'
	python3 scripts/check_architecture.py
# Unit tests of the deployment scripts (smoke test, Lambda packaging); stdlib only.
scripts-test:
	python3 -m unittest discover -s tests/scripts -p 'test_*.py'
# Lambda artifact (ADR 021): aarch64 Linux `bootstrap` for provided.al2023, cross-compiled
# with cargo-zigbuild (needs `zig` on PATH or the `ziglang` Python package) and packaged into
# a deterministic zip, so identical sources yield an identical artifact hash.
LAMBDA_TARGET ?= aarch64-unknown-linux-gnu
LAMBDA_ZIP ?= backend/target/lambda/einkaufio-api/bootstrap.zip
CARGO_ZIGBUILD ?= cargo zigbuild
lambda-build:
	$(CARGO_ZIGBUILD) --manifest-path backend/Cargo.toml --locked --release -p einkaufio-api --features lambda --bin einkaufio-api --target $(LAMBDA_TARGET)
	python3 scripts/package_lambda.py backend/target/$(LAMBDA_TARGET)/release/einkaufio-api $(LAMBDA_ZIP)
web-install:
	cd $(WEB_DIR) && npm ci --no-audit --no-fund
web-lint: web-install
	cd $(WEB_DIR) && npm run lint
web-test: web-install
	cd $(WEB_DIR) && npm test
web-build: web-install
	cd $(WEB_DIR) && npm run build
web-e2e-setup:
	cd $(WEB_DIR) && npx playwright install chromium
web-e2e: web-install web-e2e-setup
	cd $(WEB_DIR) && npm run e2e
deny:
	cargo deny --manifest-path backend/Cargo.toml check
terraform-fmt:
	terraform fmt -check -recursive infra/terraform
terraform-validate:
	@set -e; for dir in $(TERRAFORM_DIRS); do \
		terraform -chdir="$$dir" init -backend=false -input=false; \
		terraform -chdir="$$dir" validate; \
	done
CHECKOV ?= checkov
terraform-scan:
	$(CHECKOV) --directory infra/terraform --framework terraform --compact --quiet --download-external-modules false --skip-download
REDOCLY_CLI ?= @redocly/cli@1.34.5
ci-contracts: yaml-lint openapi-lint openapi-breaking
yaml-lint:
	yamllint --strict .
openapi-lint:
	npx --yes $(REDOCLY_CLI) lint --config contracts/openapi/redocly.yaml contracts/openapi/openapi.yaml
# Breaking-change detection against the default branch (oasdiff, version pinned in CI).
OASDIFF ?= oasdiff
OPENAPI_BASE_REF ?= origin/main
openapi-breaking:
	OASDIFF="$(OASDIFF)" bash scripts/openapi_breaking.sh "$(OPENAPI_BASE_REF)"
# Secret scanning of the git history (gitleaks, version pinned in CI); findings are redacted.
GITLEAKS ?= gitleaks
secret-scan:
	$(GITLEAKS) git --config .gitleaks.toml --redact --no-banner --exit-code 1 .
agent-config-check:
	bash scripts/test_agent_guardrails.sh
