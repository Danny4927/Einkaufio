output "oidc_provider_arn" {
  description = "ARN of the GitHub Actions OIDC identity provider."
  value       = aws_iam_openid_connect_provider.github.arn
}

output "plan_role_arn" {
  description = "Read-only plan role (GitHub repository variable AWS_PLAN_ROLE_ARN)."
  value       = aws_iam_role.plan.arn
}

output "deploy_role_arns" {
  description = "Deploy role per environment (GitHub environment variable AWS_DEPLOY_ROLE_ARN)."
  value       = { for name, role in aws_iam_role.deploy : name => role.arn }
}

output "workload_boundary_arns" {
  description = "Permissions boundary per environment (Terraform variable permissions_boundary_arn of the environment root)."
  value       = { for name, policy in aws_iam_policy.boundary : name => policy.arn }
}
