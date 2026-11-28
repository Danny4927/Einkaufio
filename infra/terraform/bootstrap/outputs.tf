output "state_bucket_name" {
  description = "Name of the Terraform remote state bucket."
  value       = aws_s3_bucket.state.bucket
}

output "state_bucket_arn" {
  description = "ARN of the Terraform remote state bucket."
  value       = aws_s3_bucket.state.arn
}

output "github_plan_role_arn" {
  description = "Read-only Terraform plan role for pull requests (repository variable AWS_PLAN_ROLE_ARN)."
  value       = module.github_oidc.plan_role_arn
}

output "github_deploy_role_arns" {
  description = "Deploy role per GitHub environment (environment variable AWS_DEPLOY_ROLE_ARN)."
  value       = module.github_oidc.deploy_role_arns
}

output "workload_boundary_arns" {
  description = "Permissions boundary per environment (environment root variable permissions_boundary_arn)."
  value       = module.github_oidc.workload_boundary_arns
}
