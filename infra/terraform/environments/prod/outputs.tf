output "api_base_url" {
  description = "API base URL (Function URL without trailing slash)."
  value       = module.app.api_base_url
}

output "api_function_name" {
  description = "Lambda function name."
  value       = module.app.api_function_name
}

output "web_origin" {
  description = "CloudFront origin of the web app."
  value       = module.app.web_origin
}

output "web_bucket_name" {
  description = "Web asset bucket."
  value       = module.app.web_bucket_name
}

output "web_distribution_id" {
  description = "CloudFront distribution ID."
  value       = module.app.web_distribution_id
}

output "cognito_user_pool_id" {
  description = "Cognito user pool ID."
  value       = module.app.cognito_user_pool_id
}

output "cognito_public_client_id" {
  description = "Cognito public client ID."
  value       = module.app.cognito_public_client_id
}

output "table_name" {
  description = "DynamoDB table name."
  value       = module.app.table_name
}

output "web_runtime_config" {
  description = "Content of the web client's /config.json."
  value       = module.app.web_runtime_config
}
