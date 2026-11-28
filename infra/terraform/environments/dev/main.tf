module "app" {
  source = "../../modules/app_stack"

  environment                  = "dev"
  lambda_package_path          = var.lambda_package_path
  table_name                   = var.table_name
  deployment_commit            = var.deployment_commit
  web_bucket_name              = var.web_bucket_name
  cognito_domain_prefix        = var.cognito_domain_prefix
  additional_web_origins       = var.additional_web_origins
  alert_emails                 = var.alert_emails
  monthly_budget_usd           = var.monthly_budget_usd
  lambda_reserved_concurrency  = var.lambda_reserved_concurrency
  log_retention_days           = 14
  deletion_protection          = false
  enable_admin_password_auth   = true
  permissions_boundary_arn     = var.permissions_boundary_arn
  rate_limit_capacity          = var.rate_limit_capacity
  rate_limit_refill_per_second = var.rate_limit_refill_per_second
}
