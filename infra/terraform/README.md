# Terraform infrastructure

Terraform is the source of truth for AWS resources.

- `bootstrap/`: isolated root for creating and protecting the remote state bucket.
- `environments/dev/` and `environments/prod/`: separate state roots.
- `modules/`: reusable AWS building blocks.

Modules: `dynamodb_table`, `cognito_auth`, `lambda_api`, `static_site`,
`monitoring`, `app_stack` (one complete environment; used by both `dev` and `prod`) and
`github_oidc` (CI identity, instantiated by `bootstrap/`). Nothing has been applied yet.
Runbooks: `docs/runbooks/terraform-bootstrap.md` (state bucket), `ci-cd-setup.md`
(OIDC roles, GitHub environments), `deployment-and-rollback.md`,
`restore-dynamodb-pitr.md`, `terraform-state-recovery.md`, `incident-response.md`.
Reviewed static-scan findings: `docs/terraform-scan.md` (`make terraform-scan`, part of
`make ci-terraform`). State keys: `einkaufio/{bootstrap,dev,prod}/terraform.tfstate`.

Use Terraform 1.10 or newer for S3 native state locking. Never commit state files,
plan files containing sensitive values, credentials or secret tfvars.
