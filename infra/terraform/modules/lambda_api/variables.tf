variable "function_name" {
  description = "Lambda function name."
  type        = string
}

variable "package_path" {
  description = "Path to the zip containing the `bootstrap` binary built for aarch64 Linux."
  type        = string
}

variable "dynamodb_table_arn" {
  description = "ARN of the single application table."
  type        = string
}

variable "table_name" {
  description = "Name of the application table (TABLE_NAME)."
  type        = string
}

variable "cognito_user_pool_id" {
  description = "Cognito user pool ID (COGNITO_USER_POOL_ID); its region prefix must equal the function's region."
  type        = string
}

variable "cognito_user_pool_arn" {
  description = "ARN of the same user pool; the execution role may delete users only there (cognito-idp:AdminDeleteUser, ADR 024)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:cognito-idp:[a-z0-9-]+:[0-9]{12}:userpool/[a-z0-9-]+_[A-Za-z0-9]+$", var.cognito_user_pool_arn))
    error_message = "cognito_user_pool_arn must be the ARN of one user pool (no wildcard)."
  }
}

variable "cognito_app_client_id" {
  description = "Public Cognito app client ID whose access tokens the API accepts (COGNITO_APP_CLIENT_ID)."
  type        = string
}

variable "public_app_base_url" {
  description = "HTTPS base URL of the web client; invitation links are built from it (PUBLIC_APP_BASE_URL)."
  type        = string

  validation {
    condition     = can(regex("^https://[a-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?$", var.public_app_base_url))
    error_message = "public_app_base_url must be an https URL without query, fragment or credentials."
  }
}

variable "rate_limit_capacity" {
  description = "Per-principal token-bucket burst (RATE_LIMIT_CAPACITY, ADR 016); null keeps the API default."
  type        = number
  default     = null
}

variable "rate_limit_refill_per_second" {
  description = "Per-principal token-bucket refill per second (RATE_LIMIT_REFILL_PER_SECOND, ADR 016); null keeps the API default."
  type        = number
  default     = null
}

variable "environment" {
  description = "Additional non-secret environment variables; the variables derived from the typed inputs above take precedence."
  type        = map(string)
  default     = {}
}

variable "permissions_boundary_arn" {
  description = "Permissions boundary for the execution role (required when the CI deploy role applies, ADR 022); null for none."
  type        = string
  default     = null
}

variable "deployment_commit" {
  description = "Git commit SHA of the deployed artifact, recorded in the function description and CommitSha tag."
  type        = string
  default     = "unknown"

  validation {
    condition     = can(regex("^([0-9a-f]{40}|unknown)$", var.deployment_commit))
    error_message = "deployment_commit must be a full 40-character commit SHA or 'unknown'."
  }
}

variable "memory_size" {
  description = "Memory in MB."
  type        = number
  default     = 256
}

variable "timeout_seconds" {
  description = "Function timeout in seconds."
  type        = number
  default     = 10
}

variable "reserved_concurrency" {
  description = "Reserved concurrency; first cost/abuse guard. Must be at least 1 (0 disables the function)."
  type        = number
  default     = 5

  validation {
    condition     = var.reserved_concurrency >= 1 && var.reserved_concurrency <= 50
    error_message = "reserved_concurrency must be between 1 and 50."
  }
}

variable "log_retention_days" {
  description = "CloudWatch log retention in days."
  type        = number
  default     = 14

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365], var.log_retention_days)
    error_message = "log_retention_days must be a supported CloudWatch value up to 365."
  }
}

variable "cors_allowed_origins" {
  description = "Exact browser origins the API grants CORS (CORS_ALLOWED_ORIGINS); no wildcard."
  type        = list(string)

  validation {
    condition = length(var.cors_allowed_origins) > 0 && length(var.cors_allowed_origins) <= 10 && alltrue([
      for origin in var.cors_allowed_origins :
      can(regex("^(https://[a-z0-9.-]+|http://(localhost|127\\.0\\.0\\.1))(:[0-9]{1,5})?$", origin))
    ])
    error_message = "Provide 1-10 exact origins (https://host[:port], http only for localhost/127.0.0.1), lowercase, without path or trailing slash."
  }
}

variable "tags" {
  description = "Additional tags."
  type        = map(string)
  default     = {}
}
