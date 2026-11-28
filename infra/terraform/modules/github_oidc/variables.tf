variable "github_repository" {
  description = "GitHub repository allowed to assume the roles, as owner/name (case as shown by GitHub)."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "github_repository must be owner/name."
  }
}

variable "default_branch" {
  description = "Branch whose workflows may assume the read-only plan role outside pull requests (prod plan job)."
  type        = string
  default     = "main"
}

variable "state_bucket_arn" {
  description = "ARN of the Terraform state bucket (bootstrap root)."
  type        = string
}

variable "state_key_prefix" {
  description = "Prefix of all state keys in the bucket; each environment uses <prefix>/<environment>/terraform.tfstate."
  type        = string
  default     = "einkaufio"
}

variable "resource_prefix" {
  description = "Name prefix shared by every application resource (environments use <prefix>-<environment>-*)."
  type        = string
  default     = "einkaufio"
}

variable "environments" {
  description = <<-EOT
    Deploy environments. The key is both the GitHub environment name (OIDC subject
    repo:<repository>:environment:<key>) and the resource name infix (<resource_prefix>-<key>-*).
    allow_destructive grants table and user-pool deletion (keep false for prod).
  EOT
  type = map(object({
    allow_destructive = bool
  }))

  validation {
    condition     = alltrue([for name in keys(var.environments) : can(regex("^[a-z][a-z0-9]{1,15}$", name))])
    error_message = "Environment names must be 2-16 lowercase alphanumeric characters."
  }
}

variable "max_session_duration_seconds" {
  description = "Maximum session duration of the CI roles."
  type        = number
  default     = 3600

  validation {
    condition     = var.max_session_duration_seconds >= 900 && var.max_session_duration_seconds <= 7200
    error_message = "Use a session duration between 15 minutes and 2 hours."
  }
}

variable "tags" {
  description = "Additional tags."
  type        = map(string)
  default     = {}
}
