variable "region" {
  description = "AWS region."
  type        = string
  default     = "eu-central-1"
}

variable "lambda_package_path" {
  description = "Path to the built API zip (bootstrap binary, aarch64; `make lambda-build`)."
  type        = string
}

variable "deployment_commit" {
  description = "Commit SHA of the deployed artifacts (set by the deploy workflow)."
  type        = string
  default     = "unknown"
}

variable "web_bucket_name" {
  description = "Globally unique bucket name for web assets; null derives einkaufio-prod-web-<account-id>."
  type        = string
  default     = null
}

variable "cognito_domain_prefix" {
  description = "Globally unique Cognito hosted domain prefix; null derives einkaufio-prod-<account-id>."
  type        = string
  default     = null
}

variable "additional_web_origins" {
  description = "Origins besides the CloudFront origin allowed for CORS and OAuth redirects."
  type        = list(string)
  default     = []
}

variable "alert_emails" {
  description = "Recipients for alarms and budget notifications."
  type        = list(string)
}

variable "monthly_budget_usd" {
  description = "Monthly cost budget in USD."
  type        = number
  default     = 10
}

variable "lambda_reserved_concurrency" {
  description = "Reserved Lambda concurrency (cost/abuse guard)."
  type        = number
  default     = 10
}

variable "permissions_boundary_arn" {
  description = "Workload permissions boundary (bootstrap output workload_boundary_arns[\"prod\"]); required when the CI deploy role applies."
  type        = string
  default     = null
}

variable "rate_limit_capacity" {
  description = "Per-principal token-bucket burst; null keeps the API default."
  type        = number
  default     = null
}

variable "rate_limit_refill_per_second" {
  description = "Per-principal token-bucket refill per second; null keeps the API default."
  type        = number
  default     = null
}

variable "enable_smoke_test_user" {
  description = "Allow IAM-authorized sign-in of a dedicated smoke-test user in prod (off until reviewed, ADR 022)."
  type        = bool
  default     = false
}

variable "table_name" {
  description = "Application table name override (restore only, docs/runbooks/restore-dynamodb-pitr.md); null uses einkaufio-prod-main."
  type        = string
  default     = null
}
