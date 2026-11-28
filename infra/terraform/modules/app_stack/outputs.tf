output "api_base_url" {
  description = "API base URL (Function URL without trailing slash)."
  value       = module.api.api_base_url
}

output "api_function_name" {
  description = "Lambda function name."
  value       = module.api.function_name
}

output "web_origin" {
  description = "Canonical web origin (CloudFront)."
  value       = local.web_origin
}

output "web_bucket_name" {
  description = "Web asset bucket."
  value       = module.web.bucket_name
}

output "web_distribution_id" {
  description = "CloudFront distribution ID (cache invalidation after an asset upload)."
  value       = module.web.distribution_id
}

output "cognito_user_pool_id" {
  description = "Cognito user pool ID."
  value       = module.auth.user_pool_id
}

output "cognito_public_client_id" {
  description = "Cognito public client ID."
  value       = module.auth.public_client_id
}

output "table_name" {
  description = "DynamoDB table name."
  value       = module.table.name
}

output "web_runtime_config" {
  description = "JSON for the web client's /config.json (ADR 020); public identifiers only."
  value = jsonencode({
    issuer     = module.auth.issuer
    clientId   = module.auth.public_client_id
    apiBaseUrl = module.api.api_base_url
    scope      = "openid"
    logoutUrl  = "${module.auth.hosted_ui_base_url}/logout"
  })
}
