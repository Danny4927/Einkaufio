# ADR 022: CI/CD with GitHub OIDC roles, reviewed plans and release promotion

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 011 (Terraform), ADR 012 (quality gates), ADR 013 (walking skeleton), ADR 021 (Lambda artifact)

## Context

Roadmap A3, A8, D3 and D4 need deployments without long-lived AWS keys, PR plans that cannot change anything, a protected production path that applies exactly what was reviewed, and identical artifacts in dev and prod. The quality-gate track adds secret scanning, a Terraform scan in CI and OpenAPI breaking-change detection.

## Decision

### Identity (`modules/github_oidc`, applied from `bootstrap/`)

- One GitHub OIDC provider (audience `sts.amazonaws.com`).
- **Plan role** `einkaufio-github-plan`: subjects `repo:<repo>:pull_request` and `repo:<repo>:ref:refs/heads/main`. Metadata reads for the resources Terraform manages and `s3:GetObject` on the state prefix only. No application data (no DynamoDB item reads, no Cognito user listing, no log events), no writes; plans run with `-lock=false`.
- **Deploy role per environment** `einkaufio-github-deploy-<env>`: subject `repo:<repo>:environment:<env>` only, so GitHub environment protection rules (required reviewers for prod) gate every use. Writes are limited to resources named `einkaufio-<env>-*`, the environment's state key and lock file, user pools and CloudFront distributions tagged `Environment=<env>` (request tags on creation), and roles that carry the environment's **permissions boundary** (`einkaufio-<env>-workload-boundary`: own logs, item actions on the own table, `cognito-idp:AdminDeleteUser` on the environment's tagged user pools since ADR 024). Removing or replacing a boundary is explicitly denied. Table, user-pool and bucket deletion is granted only where `allow_destructive` is set (dev).
- The roles cannot modify themselves (different name prefix) and are created by an administrator, never by CI.

### Workflows

- `terraform-plan.yml` (pull requests touching Terraform, same-repository branches only): plans dev and prod with the plan role; publishes a summary of resource addresses and actions as job summary and artifact. Full plans are not published, because they can contain personal data (alert e-mail addresses) and the repository may be public; alert subscriptions are keyed by position so addresses contain no e-mail.
- `deploy-dev.yml` (push to main): builds the Lambda zip and the web bundle once, uploads them with `SHA256SUMS` and `release.json` (commit, run) as `release-<sha>` (90 days), then calls `deploy-environment.yml`.
- `deploy-environment.yml` (reusable, job bound to the GitHub environment): verifies checksums and commit, checks out the release commit, makes a fresh plan, optionally requires it to equal a reviewed change set, applies, writes `/config.json` from the Terraform output `web_runtime_config`, uploads assets (hashed bundles immutable, everything else `no-cache`), invalidates CloudFront, runs `scripts/smoke_test.py` and records commit, artifact hashes and URLs in the job summary. The commit is also recorded on the Lambda function (description and `CommitSha` tag).
- `deploy-prod.yml` (manual, main only): accepts only a successful `Deploy dev` run of main, plans prod with the plan role for review, then the prod deploy job waits for environment approval and refuses to apply unless its fresh plan's change set equals the reviewed one. The same `release-<sha>` artifact is deployed.
- Smoke-test sign-in uses `ADMIN_USER_PASSWORD_AUTH` through `cognito-idp:AdminInitiateAuth` with the deploy role, so no public password flow is enabled; the flow is on in dev and off in prod until reviewed (`enable_smoke_test_user`). Prod smoke tests then cover health, fail-closed authentication, CORS and the web runtime config.

### Gates

- `make secret-scan`: gitleaks v8.30.1 over the full git history (CI job `security / gitleaks-secret-scan`), findings redacted.
- `make ci-terraform` now includes `make terraform-scan` (Checkov 3.2.469).
- `make openapi-breaking` (part of `make ci-contracts`): oasdiff v1.37.0 compares the contract with `origin/main`; ERR-level breaking changes fail unless `info.version`'s major version is raised, which declares an incompatible release explicitly in the reviewed diff.
- Tools are pinned by exact version and installed from package registries (`go install`, `pip`, `taiki-e/install-action`); actions follow the repository convention of major-version tags.

## Consequences

- No AWS access keys are stored in GitHub. Repository variables: `AWS_PLAN_ROLE_ARN`, `TF_STATE_BUCKET`, `TF_PLAN_ENVIRONMENTS`, `DEV_/PROD_PERMISSIONS_BOUNDARY_ARN`; environment variables: `AWS_DEPLOY_ROLE_ARN`, `PERMISSIONS_BOUNDARY_ARN`; secrets: `ALERT_EMAILS_JSON`, `SMOKE_TEST_USERNAME`/`SMOKE_TEST_PASSWORD` (docs/runbooks/ci-cd-setup.md).
- PR plans use a placeholder Lambda package, so the function code always shows as changed there.
- Dev and prod share one AWS account. Resource-level isolation relies on name prefixes and `Environment` tags; CloudFront OAC and response-headers policies have no resource-level scope. Separate accounts per environment remain the stronger option before production data matters (D3 review).
- The IAM action lists are derived from the provider's API usage and have not run against AWS yet. The first plan and apply may surface `AccessDenied` for a missing read action; extend the list narrowly, never with service-wide wildcards.
- Checkov does not evaluate the for_each deploy-policy documents; they are reviewed by hand (docs/terraform-scan.md).

## Accepted risks

These are known gaps of the single-account setup, accepted for dev and to be closed before production data matters (D3 review):

- **Dev deploy role can modify shared CloudFront policies.** CloudFront origin access controls and response-headers policies support neither resource-level scoping nor tag conditions, so the dev deploy role can change the policies the prod distribution uses (including the CSP). Mitigation needs separate AWS accounts per environment; until then a compromised dev deployment can weaken prod response headers.
- **The PR plan role can read every environment's state.** `s3:GetObject` covers the whole state prefix, so any same-repository PR branch can read dev and prod state, which contains resource attributes and outputs (no application data, but e.g. alert subscription endpoints). Per-environment plan roles or state buckets would narrow this.
- **The plan-equality gate compares only addresses and actions.** The prod apply refuses a change set that differs from the reviewed one in resource addresses or actions, but a changed attribute value under the same address and action passes. The gate relies on the same release commit and artifact and on environment approval; comparing a digest of the redacted attribute diff would close it.
- **CSP `connect-src` allows any regional Lambda Function URL.** `https://*.lambda-url.<region>.on.aws` is a wildcard because the function URL host is only known after apply; injected script could exfiltrate to an attacker-owned function URL in the same region. A custom API domain or writing the exact host into the response-headers policy removes the wildcard.
