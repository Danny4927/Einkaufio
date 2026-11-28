# GitHub Actions OIDC federation for Terraform plan and deploy (roadmap A3, ADR 022).
#
# - One read-only plan role for pull requests and default-branch plan jobs. It can read
#   resource metadata and Terraform state, never application data, and cannot write
#   anything (plans run with -lock=false).
# - One deploy role per environment, assumable only from a job bound to the GitHub
#   environment of the same name (protection rules such as required reviewers apply). Write
#   access is limited to resources named <resource_prefix>-<environment>-*, the
#   environment's state key, and roles that carry the environment's permissions boundary.

data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

data "aws_region" "current" {}

locals {
  account   = data.aws_caller_identity.current.account_id
  partition = data.aws_partition.current.partition
  region    = data.aws_region.current.region
  oidc_host = "token.actions.githubusercontent.com"

  plan_subjects = [
    "repo:${var.github_repository}:pull_request",
    "repo:${var.github_repository}:ref:refs/heads/${var.default_branch}",
  ]

  # Every application resource of every environment (read-only plan scope).
  all_prefix = "${var.resource_prefix}-"
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${local.oidc_host}"
  client_id_list = ["sts.amazonaws.com"]
  tags           = var.tags
}

# ---------------------------------------------------------------------------
# Read-only plan role
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "plan_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values   = local.plan_subjects
    }
  }
}

# Metadata reads Terraform needs to refresh state. Deliberately absent: dynamodb:GetItem/
# Query/Scan, s3:GetObject outside the state prefix, cognito-idp:ListUsers/AdminGetUser,
# logs:GetLogEvents, lambda:InvokeFunction - no application or personal data.
data "aws_iam_policy_document" "read_only" {
  # checkov:skip=CKV_AWS_356:Describe/List APIs below do not support resource-level permissions; they return configuration metadata only.
  statement {
    sid = "StateRead"
    actions = [
      "s3:GetObject",
    ]
    resources = ["${var.state_bucket_arn}/${var.state_key_prefix}/*"]
  }

  statement {
    sid       = "StateList"
    actions   = ["s3:ListBucket"]
    resources = [var.state_bucket_arn]
  }

  statement {
    sid = "MetadataWithoutResourceScope"
    actions = [
      "cloudfront:GetCachePolicy",
      "cloudfront:GetDistribution",
      "cloudfront:GetDistributionConfig",
      "cloudfront:GetOriginAccessControl",
      "cloudfront:GetResponseHeadersPolicy",
      "cloudfront:ListCachePolicies",
      "cloudfront:ListTagsForResource",
      "cloudwatch:DescribeAlarms",
      "cognito-idp:DescribeUserPoolDomain",
      "logs:DescribeLogGroups",
    ]
    resources = ["*"]
  }

  statement {
    sid = "ApplicationMetadata"
    actions = [
      "budgets:ListTagsForResource",
      "budgets:ViewBudget",
      "cloudwatch:ListTagsForResource",
      "cognito-idp:DescribeUserPool",
      "cognito-idp:DescribeUserPoolClient",
      "cognito-idp:GetUserPoolMfaConfig",
      "cognito-idp:ListTagsForResource",
      "dynamodb:DescribeContinuousBackups",
      "dynamodb:DescribeTable",
      "dynamodb:DescribeTimeToLive",
      "dynamodb:ListTagsOfResource",
      "iam:GetOpenIDConnectProvider",
      "iam:GetPolicy",
      "iam:GetPolicyVersion",
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListAttachedRolePolicies",
      "iam:ListRolePolicies",
      "iam:ListRoleTags",
      "lambda:GetFunction",
      "lambda:GetFunctionCodeSigningConfig",
      "lambda:GetFunctionConcurrency",
      "lambda:GetFunctionConfiguration",
      "lambda:GetFunctionUrlConfig",
      "lambda:GetPolicy",
      "lambda:GetRuntimeManagementConfig",
      "lambda:ListTags",
      "lambda:ListVersionsByFunction",
      "logs:ListTagsForResource",
      "logs:ListTagsLogGroup",
      "s3:GetAccelerateConfiguration",
      "s3:GetBucket*",
      "s3:GetEncryptionConfiguration",
      "s3:GetLifecycleConfiguration",
      "s3:GetReplicationConfiguration",
      "sns:GetSubscriptionAttributes",
      "sns:GetTopicAttributes",
      "sns:ListSubscriptionsByTopic",
      "sns:ListTagsForResource",
    ]
    resources = [
      "arn:${local.partition}:budgets::${local.account}:budget/${local.all_prefix}*",
      "arn:${local.partition}:cloudwatch:${local.region}:${local.account}:alarm:${local.all_prefix}*",
      "arn:${local.partition}:cognito-idp:${local.region}:${local.account}:userpool/*",
      "arn:${local.partition}:dynamodb:${local.region}:${local.account}:table/${local.all_prefix}*",
      "arn:${local.partition}:iam::${local.account}:oidc-provider/${local.oidc_host}",
      "arn:${local.partition}:iam::${local.account}:policy/${local.all_prefix}*",
      "arn:${local.partition}:iam::${local.account}:role/${local.all_prefix}*",
      "arn:${local.partition}:lambda:${local.region}:${local.account}:function:${local.all_prefix}*",
      "arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/aws/lambda/${local.all_prefix}*",
      "arn:${local.partition}:s3:::${local.all_prefix}*",
      "arn:${local.partition}:sns:${local.region}:${local.account}:${local.all_prefix}*",
    ]
  }
}

resource "aws_iam_role" "plan" {
  name                 = "${var.resource_prefix}-github-plan"
  description          = "Read-only Terraform plan from GitHub Actions (pull requests, ${var.default_branch})."
  assume_role_policy   = data.aws_iam_policy_document.plan_trust.json
  max_session_duration = var.max_session_duration_seconds
  tags                 = var.tags
}

resource "aws_iam_role_policy" "plan" {
  name   = "terraform-plan-read-only"
  role   = aws_iam_role.plan.id
  policy = data.aws_iam_policy_document.read_only.json
}

# ---------------------------------------------------------------------------
# Per-environment permissions boundary for roles the deploy role creates
# ---------------------------------------------------------------------------

# The Lambda execution role created by Terraform must carry this boundary, so the deploy
# role cannot mint a role with more rights than the application needs (no privilege
# escalation through iam:CreateRole/PutRolePolicy).
data "aws_iam_policy_document" "boundary" {
  for_each = var.environments

  statement {
    sid       = "OwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/aws/lambda/${var.resource_prefix}-${each.key}-*:*"]
  }

  statement {
    sid = "ApplicationTable"
    actions = [
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:UpdateItem",
    ]
    resources = [
      "arn:${local.partition}:dynamodb:${local.region}:${local.account}:table/${var.resource_prefix}-${each.key}-*",
      "arn:${local.partition}:dynamodb:${local.region}:${local.account}:table/${var.resource_prefix}-${each.key}-*/index/*",
    ]
  }

  # Account deletion removes the caller's user (ADR 024). Pool ARNs carry generated ids, so
  # the boundary scopes by the Environment tag; the execution role names the exact pool.
  statement {
    sid       = "EnvironmentPoolUserDeletion"
    actions   = ["cognito-idp:AdminDeleteUser"]
    resources = ["arn:${local.partition}:cognito-idp:${local.region}:${local.account}:userpool/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Environment"
      values   = [each.key]
    }
  }
}

resource "aws_iam_policy" "boundary" {
  for_each = var.environments

  name        = "${var.resource_prefix}-${each.key}-workload-boundary"
  description = "Permissions boundary for ${each.key} workload roles created by the deploy role."
  policy      = data.aws_iam_policy_document.boundary[each.key].json
  tags        = var.tags
}

# ---------------------------------------------------------------------------
# Per-environment deploy role
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "deploy_trust" {
  for_each = var.environments

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Only jobs that declare `environment: <name>`; environment protection rules gate them.
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values   = ["repo:${var.github_repository}:environment:${each.key}"]
    }
  }
}

data "aws_iam_policy_document" "deploy" {
  for_each = var.environments

  # Reviewed manually (docs/terraform-scan.md): Checkov does not evaluate these for_each
  # documents. Unscoped resources ("*") are limited to APIs without resource-level
  # permissions (CreateUserPool, CreateDistribution: request-tag conditions; OAC and response
  # headers policies: configuration objects only). Every other write is limited to
  # <prefix>-<environment>-* names, the environment's state key or the boundary.
  source_policy_documents = [data.aws_iam_policy_document.read_only.json]

  statement {
    sid = "StateReadWrite"
    actions = [
      "s3:GetObject",
      "s3:PutObject",
    ]
    resources = ["${var.state_bucket_arn}/${var.state_key_prefix}/${each.key}/terraform.tfstate"]
  }

  statement {
    sid = "StateLock"
    actions = [
      "s3:DeleteObject",
      "s3:GetObject",
      "s3:PutObject",
    ]
    resources = ["${var.state_bucket_arn}/${var.state_key_prefix}/${each.key}/terraform.tfstate.tflock"]
  }

  statement {
    sid = "Table"
    actions = concat([
      "dynamodb:CreateTable",
      "dynamodb:TagResource",
      "dynamodb:UntagResource",
      "dynamodb:UpdateContinuousBackups",
      "dynamodb:UpdateTable",
      "dynamodb:UpdateTimeToLive",
    ], each.value.allow_destructive ? ["dynamodb:DeleteTable"] : [])
    resources = ["arn:${local.partition}:dynamodb:${local.region}:${local.account}:table/${var.resource_prefix}-${each.key}-*"]
  }

  statement {
    sid       = "UserPoolCreate"
    actions   = ["cognito-idp:CreateUserPool", "cognito-idp:TagResource"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Environment"
      values   = [each.key]
    }
  }

  statement {
    sid = "UserPoolManage"
    actions = concat([
      # Smoke test sign-in of the dedicated test user (scripts/smoke_test.py).
      "cognito-idp:AdminInitiateAuth",
      "cognito-idp:CreateUserPoolClient",
      "cognito-idp:CreateUserPoolDomain",
      "cognito-idp:DeleteUserPoolClient",
      "cognito-idp:DeleteUserPoolDomain",
      "cognito-idp:SetUserPoolMfaConfig",
      "cognito-idp:TagResource",
      "cognito-idp:UntagResource",
      "cognito-idp:UpdateUserPool",
      "cognito-idp:UpdateUserPoolClient",
      "cognito-idp:UpdateUserPoolDomain",
    ], each.value.allow_destructive ? ["cognito-idp:DeleteUserPool"] : [])
    resources = ["arn:${local.partition}:cognito-idp:${local.region}:${local.account}:userpool/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Environment"
      values   = [each.key]
    }
  }

  statement {
    sid = "Function"
    actions = [
      "lambda:AddPermission",
      "lambda:CreateFunction",
      "lambda:CreateFunctionUrlConfig",
      "lambda:DeleteFunction",
      "lambda:DeleteFunctionConcurrency",
      "lambda:DeleteFunctionUrlConfig",
      "lambda:PutFunctionConcurrency",
      "lambda:RemovePermission",
      "lambda:TagResource",
      "lambda:UntagResource",
      "lambda:UpdateFunctionCode",
      "lambda:UpdateFunctionConfiguration",
      "lambda:UpdateFunctionUrlConfig",
    ]
    resources = ["arn:${local.partition}:lambda:${local.region}:${local.account}:function:${var.resource_prefix}-${each.key}-*"]
  }

  statement {
    sid = "WorkloadRolesWithBoundary"
    actions = [
      "iam:CreateRole",
      "iam:DeleteRolePolicy",
      "iam:PutRolePolicy",
    ]
    resources = ["arn:${local.partition}:iam::${local.account}:role/${var.resource_prefix}-${each.key}-*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.boundary[each.key].arn]
    }
  }

  statement {
    sid = "WorkloadRoles"
    actions = [
      "iam:DeleteRole",
      "iam:ListInstanceProfilesForRole",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
      "iam:UpdateRoleDescription",
    ]
    resources = ["arn:${local.partition}:iam::${local.account}:role/${var.resource_prefix}-${each.key}-*"]
  }

  statement {
    sid       = "PassWorkloadRoleToLambda"
    actions   = ["iam:PassRole"]
    resources = ["arn:${local.partition}:iam::${local.account}:role/${var.resource_prefix}-${each.key}-*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com"]
    }
  }

  statement {
    sid    = "KeepBoundaries"
    effect = "Deny"
    actions = [
      "iam:DeleteRolePermissionsBoundary",
      "iam:PutRolePermissionsBoundary",
    ]
    resources = ["*"]
  }

  statement {
    sid = "LogGroup"
    actions = [
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:DeleteRetentionPolicy",
      "logs:PutRetentionPolicy",
      "logs:TagLogGroup",
      "logs:TagResource",
      "logs:UntagLogGroup",
      "logs:UntagResource",
    ]
    resources = [
      "arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/aws/lambda/${var.resource_prefix}-${each.key}-*",
      "arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/aws/lambda/${var.resource_prefix}-${each.key}-*:*",
    ]
  }

  statement {
    sid = "WebBucket"
    actions = concat([
      "s3:CreateBucket",
      "s3:DeleteBucketPolicy",
      "s3:PutBucketOwnershipControls",
      "s3:PutBucketPolicy",
      "s3:PutBucketPublicAccessBlock",
      "s3:PutBucketTagging",
      "s3:PutEncryptionConfiguration",
    ], each.value.allow_destructive ? ["s3:DeleteBucket"] : [])
    resources = ["arn:${local.partition}:s3:::${var.resource_prefix}-${each.key}-*"]
  }

  statement {
    sid = "WebAssets"
    actions = [
      "s3:DeleteObject",
      "s3:GetObject",
      "s3:PutObject",
    ]
    resources = ["arn:${local.partition}:s3:::${var.resource_prefix}-${each.key}-*/*"]
  }

  statement {
    sid = "CdnConfiguration"
    actions = [
      "cloudfront:CreateOriginAccessControl",
      "cloudfront:CreateResponseHeadersPolicy",
      "cloudfront:DeleteOriginAccessControl",
      "cloudfront:DeleteResponseHeadersPolicy",
      "cloudfront:UpdateOriginAccessControl",
      "cloudfront:UpdateResponseHeadersPolicy",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "DistributionCreate"
    actions   = ["cloudfront:CreateDistribution", "cloudfront:CreateDistributionWithTags", "cloudfront:TagResource"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Environment"
      values   = [each.key]
    }
  }

  statement {
    sid = "DistributionManage"
    actions = [
      "cloudfront:CreateInvalidation",
      "cloudfront:DeleteDistribution",
      "cloudfront:GetInvalidation",
      "cloudfront:TagResource",
      "cloudfront:UntagResource",
      "cloudfront:UpdateDistribution",
    ]
    resources = ["arn:${local.partition}:cloudfront::${local.account}:distribution/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Environment"
      values   = [each.key]
    }
  }

  statement {
    sid = "Alerts"
    actions = [
      "sns:CreateTopic",
      "sns:DeleteTopic",
      "sns:SetSubscriptionAttributes",
      "sns:SetTopicAttributes",
      "sns:Subscribe",
      "sns:TagResource",
      "sns:Unsubscribe",
      "sns:UntagResource",
    ]
    resources = ["arn:${local.partition}:sns:${local.region}:${local.account}:${var.resource_prefix}-${each.key}-*"]
  }

  statement {
    sid = "Alarms"
    actions = [
      "cloudwatch:DeleteAlarms",
      "cloudwatch:PutMetricAlarm",
      "cloudwatch:TagResource",
      "cloudwatch:UntagResource",
    ]
    resources = ["arn:${local.partition}:cloudwatch:${local.region}:${local.account}:alarm:${var.resource_prefix}-${each.key}-*"]
  }

  statement {
    sid = "Budget"
    actions = [
      "budgets:ModifyBudget",
      "budgets:TagResource",
      "budgets:UntagResource",
    ]
    resources = ["arn:${local.partition}:budgets::${local.account}:budget/${var.resource_prefix}-${each.key}-*"]
  }
}

resource "aws_iam_role" "deploy" {
  for_each = var.environments

  name                 = "${var.resource_prefix}-github-deploy-${each.key}"
  description          = "Terraform apply and asset deployment for ${each.key} from the GitHub environment ${each.key}."
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust[each.key].json
  max_session_duration = var.max_session_duration_seconds
  tags                 = var.tags
}

resource "aws_iam_role_policy" "deploy" {
  for_each = var.environments

  name   = "terraform-deploy-${each.key}"
  role   = aws_iam_role.deploy[each.key].id
  policy = data.aws_iam_policy_document.deploy[each.key].json
}
