# One complete Einkaufio environment: table, Cognito, API Lambda, web hosting, monitoring.
# The dev and prod roots instantiate this module with environment-specific settings, so
# both run the same topology and the same artifacts can be promoted (roadmap D3).

data "aws_caller_identity" "current" {}

data "aws_region" "current" {}

locals {
  name_prefix   = "${var.project}-${var.environment}"
  account       = data.aws_caller_identity.current.account_id
  region        = data.aws_region.current.region
  bucket_name   = coalesce(var.web_bucket_name, "${local.name_prefix}-web-${local.account}")
  domain_prefix = coalesce(var.cognito_domain_prefix, "${local.name_prefix}-${local.account}")
  table_name    = coalesce(var.table_name, "${local.name_prefix}-main")

  # The CloudFront origin is the canonical web origin: CORS, OAuth redirects and invitation
  # links derive from it, so no second apply is needed once the distribution exists.
  web_origin  = "https://${module.web.distribution_domain_name}"
  web_origins = distinct(concat([local.web_origin], var.additional_web_origins))
}

module "table" {
  source              = "../dynamodb_table"
  name                = local.table_name
  deletion_protection = var.deletion_protection
}

module "auth" {
  source                     = "../cognito_auth"
  name                       = local.name_prefix
  domain_prefix              = local.domain_prefix
  callback_urls              = [for origin in local.web_origins : "${origin}/auth/callback"]
  logout_urls                = [for origin in local.web_origins : "${origin}/"]
  deletion_protection        = var.deletion_protection
  enable_admin_password_auth = var.enable_admin_password_auth
}

module "api" {
  source                       = "../lambda_api"
  function_name                = "${local.name_prefix}-api"
  package_path                 = var.lambda_package_path
  deployment_commit            = var.deployment_commit
  dynamodb_table_arn           = module.table.arn
  table_name                   = module.table.name
  cognito_user_pool_id         = module.auth.user_pool_id
  cognito_user_pool_arn        = module.auth.user_pool_arn
  cognito_app_client_id        = module.auth.public_client_id
  cors_allowed_origins         = local.web_origins
  public_app_base_url          = local.web_origin
  rate_limit_capacity          = var.rate_limit_capacity
  rate_limit_refill_per_second = var.rate_limit_refill_per_second
  reserved_concurrency         = var.lambda_reserved_concurrency
  log_retention_days           = var.log_retention_days
  permissions_boundary_arn     = var.permissions_boundary_arn
}

module "web" {
  source                  = "../static_site"
  bucket_name             = local.bucket_name
  content_security_policy = "default-src 'self'; connect-src 'self' https://*.lambda-url.${local.region}.on.aws https://cognito-idp.${local.region}.amazonaws.com https://${local.domain_prefix}.auth.${local.region}.amazoncognito.com; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
}

module "monitoring" {
  source               = "../monitoring"
  name_prefix          = local.name_prefix
  lambda_function_name = module.api.function_name
  dynamodb_table_name  = module.table.name
  alert_emails         = var.alert_emails
  monthly_budget_usd   = var.monthly_budget_usd
}
