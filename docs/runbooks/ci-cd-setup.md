# Runbook: CI/CD setup (GitHub OIDC, environments, variables)

Status: prepared, not applied (roadmap A3, ADR 022). Requires the bootstrap root
(docs/runbooks/terraform-bootstrap.md) and repository admin rights on GitHub.

## 1. Create the CI roles

```sh
cd infra/terraform/bootstrap
terraform plan -var state_bucket_name=einkaufio-tfstate-<account-id> \
  -var github_repository=<owner>/<repo> -out bootstrap.tfplan
terraform apply bootstrap.tfplan
terraform output github_plan_role_arn github_deploy_role_arns workload_boundary_arns
```

Review the plan: one OIDC provider, `einkaufio-github-plan`, `einkaufio-github-deploy-dev`,
`einkaufio-github-deploy-prod`, and two `einkaufio-<env>-workload-boundary` policies.

## 2. GitHub environments

- `dev`: deployment branch rule `main`.
- `prod`: deployment branch rule `main`, **required reviewers** (at least one person other
  than the author), prevent self-review. This approval is what gates `deploy-prod.yml`.

## 3. Variables and secrets

| Scope | Name | Value |
| --- | --- | --- |
| Repository variable | `AWS_PLAN_ROLE_ARN` | `github_plan_role_arn` |
| Repository variable | `TF_STATE_BUCKET` | state bucket name |
| Repository variable | `TF_PLAN_ENVIRONMENTS` | `dev` (later `dev prod`) |
| Repository variable | `DEV_PERMISSIONS_BOUNDARY_ARN`, `PROD_PERMISSIONS_BOUNDARY_ARN` | `workload_boundary_arns` |
| Repository variable | `PROD_SMOKE_AUTH` | `1` only after `enable_smoke_test_user` is reviewed for prod |
| Repository secret | `ALERT_EMAILS_JSON` | e.g. `["ops@example.com"]` |
| Environment variable (dev, prod) | `AWS_DEPLOY_ROLE_ARN` | `github_deploy_role_arns[<env>]` |
| Environment variable (dev, prod) | `PERMISSIONS_BOUNDARY_ARN` | `workload_boundary_arns[<env>]` |
| Environment secret (dev) | `SMOKE_TEST_USERNAME`, `SMOKE_TEST_PASSWORD` | dedicated smoke-test user (step 4) |

## 4. Smoke-test user (dev)

After the first dev apply, an administrator creates a user that owns nothing but its own
temporary smoke lists (`admin-create-user` with a verified e-mail of a team mailbox, then
`admin-set-user-password --permanent` with a generated password of at least 20 characters)
and stores the credentials only as the dev environment secrets above. Rotate the password
on suspicion of disclosure (docs/runbooks/incident-response.md).

## 5. First run

1. Open a PR touching `infra/terraform`: the `Terraform plan` workflow must produce a summary
   for dev. `AccessDenied` means a read action is missing from `modules/github_oidc`; add
   that single action, re-apply bootstrap, re-run.
2. Merge to main: `Deploy dev` builds, applies, uploads and smoke-tests. Confirm the SNS
   e-mail subscriptions.
3. Record the run links as evidence in the roadmap (A3, A8).

After CI check names are stable, configure branch protection with the required checks
(roadmap quality-gate track).
