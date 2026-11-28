# GitHub Actions OIDC provider, read-only plan role and per-environment deploy roles
# (roadmap A3, ADR 022). Applied together with the state bucket by an administrator; CI
# roles never manage themselves.
module "github_oidc" {
  source = "../modules/github_oidc"

  github_repository = var.github_repository
  state_bucket_arn  = aws_s3_bucket.state.arn

  environments = {
    dev  = { allow_destructive = true }
    prod = { allow_destructive = false }
  }
}
