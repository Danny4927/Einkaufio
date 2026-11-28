variable "project" {
  description = "Project name; every resource is named <project>-<environment>-*, which the CI deploy roles rely on (ADR 022)."
  type        = string
  default     = "einkaufio"

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{2,20}$", var.project))
    error_message = "project must be 3-21 lowercase alphanumeric characters."
  }
}

variable "environment" {
  description = "Environment name (dev, prod); also the GitHub environment that deploys it."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,15}$", var.environment))
    error_message = "environment must be 2-16 lowercase alphanumeric characters."
  }
}

variable "lambda_package_path" {
  description = "Path to the API zip (`bootstrap` built for aarch64 Linux, `make lambda-build`)."
  type        = string
}

variable "deployment_commit" {
  description = "Commit SHA of the deployed artifacts (recorded on the Lambda function)."
  type        = string
  default     = "unknown"
}

variable "web_bucket_name" {
  description = "Globally unique web asset bucket name; null derives <project>-<environment>-web-<account-id>."
  type        = string
  default     = null
}

variable "cognito_domain_prefix" {
  description = "Globally unique Cognito hosted domain prefix; null derives <project>-<environment>-<account-id>."
  type        = string
  default     = null
}

variable "additional_web_origins" {
  description = "Extra exact origins for CORS and OAuth redirects besides the CloudFront origin (e.g. http://localhost:4200 in dev)."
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
}

variable "lambda_reserved_concurrency" {
  description = "Reserved Lambda concurrency (cost/abuse guard)."
  type        = number
}

variable "log_retention_days" {
  description = "API log retention in days."
  type        = number
  default     = 14
}

variable "deletion_protection" {
  description = "Deletion protection for the table and the user pool."
  type        = bool
}

variable "enable_admin_password_auth" {
  description = "Allow IAM-authorized ADMIN_USER_PASSWORD_AUTH for the smoke-test user (ADR 022)."
  type        = bool
  default     = false
}

variable "permissions_boundary_arn" {
  description = "Permissions boundary for the Lambda execution role (bootstrap output workload_boundary_arns[environment]); required when the CI deploy role applies."
  type        = string
  default     = null
}

variable "rate_limit_capacity" {
  description = "Per-principal token-bucket burst; null keeps the API default (ADR 016)."
  type        = number
  default     = null
}

variable "rate_limit_refill_per_second" {
  description = "Per-principal token-bucket refill per second; null keeps the API default (ADR 016)."
  type        = number
  default     = null
}

variable "table_name" {
  description = "Application table name; null uses <project>-<environment>-main. Set only to switch to a restored table (docs/runbooks/restore-dynamodb-pitr.md); it must keep the <project>-<environment>- prefix."
  type        = string
  default     = null
}
