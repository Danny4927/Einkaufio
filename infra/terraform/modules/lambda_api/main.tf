locals {
  required_environment = merge(
    {
      TABLE_NAME            = var.table_name
      COGNITO_USER_POOL_ID  = var.cognito_user_pool_id
      COGNITO_APP_CLIENT_ID = var.cognito_app_client_id
      CORS_ALLOWED_ORIGINS  = join(",", var.cors_allowed_origins)
      PUBLIC_APP_BASE_URL   = var.public_app_base_url
    },
    var.rate_limit_capacity == null ? {} : { RATE_LIMIT_CAPACITY = tostring(var.rate_limit_capacity) },
    var.rate_limit_refill_per_second == null ? {} : { RATE_LIMIT_REFILL_PER_SECOND = tostring(var.rate_limit_refill_per_second) },
  )
}

resource "aws_cloudwatch_log_group" "this" {
  # checkov:skip=CKV_AWS_158:Log groups use the AWS-managed key; no KMS cost until logs contain regulated data. Tokens are never logged.
  # checkov:skip=CKV_AWS_338:Retention is deliberately short (cost and data minimisation); configurable per environment.
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  name                 = "${var.function_name}-exec"
  assume_role_policy   = data.aws_iam_policy_document.assume.json
  permissions_boundary = var.permissions_boundary_arn
  tags                 = var.tags
}

# Least privilege: write only to its own log group, access only the one
# table (item CRUD, query, transactions; no Scan, no table management) and
# delete users only in the one user pool (account deletion, ADR 024). No
# ListUsers/AdminGetUser: the user is addressed by the verified token `sub`,
# so the role cannot enumerate or read the pool.
data "aws_iam_policy_document" "this" {
  statement {
    sid       = "OwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }

  statement {
    sid = "TableAccess"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
      "dynamodb:BatchGetItem",
      # Bounded deletion sweeps (ADR 019).
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
    ]
    resources = [
      var.dynamodb_table_arn,
      "${var.dynamodb_table_arn}/index/*",
    ]
  }

  statement {
    sid       = "DeleteOwnPoolUsers"
    actions   = ["cognito-idp:AdminDeleteUser"]
    resources = [var.cognito_user_pool_arn]
  }
}

resource "aws_iam_role_policy" "this" {
  name   = "${var.function_name}-least-privilege"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.this.json
}

resource "aws_lambda_function" "this" {
  # checkov:skip=CKV_AWS_116:Synchronous Function URL invocation; a DLQ only applies to async invocations.
  # checkov:skip=CKV_AWS_117:ADR 001 excludes VPC/NAT in v1; the function only calls public AWS endpoints.
  # checkov:skip=CKV_AWS_173:Environment holds only non-secret configuration (table name, user pool and client ID, origins, public URL, limits); AWS-managed key is sufficient.
  # checkov:skip=CKV_AWS_272:Code signing is deferred until a CI deploy pipeline publishes signed artifacts.
  # checkov:skip=CKV_AWS_50:X-Ray tracing is deferred for cost; CloudWatch alarms cover errors/throttles.
  function_name                  = var.function_name
  description                    = "Einkaufio API, commit ${var.deployment_commit}"
  role                           = aws_iam_role.this.arn
  runtime                        = "provided.al2023"
  handler                        = "bootstrap"
  architectures                  = ["arm64"]
  filename                       = var.package_path
  source_code_hash               = filebase64sha256(var.package_path)
  memory_size                    = var.memory_size
  timeout                        = var.timeout_seconds
  reserved_concurrent_executions = var.reserved_concurrency

  # Read and validated once at startup; any invalid value aborts the cold start (ADR 021).
  # AWS_REGION and the session credentials are provided by the Lambda runtime.
  environment {
    variables = merge(var.environment, local.required_environment)
  }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.this.name
  }

  depends_on = [aws_iam_role_policy.this]

  tags = merge(var.tags, { CommitSha = var.deployment_commit })
}

# AuthType NONE is an accepted decision (arc42 section 8, docs/security.md):
# every application route validates Cognito JWTs in the Rust API.
#
# No `cors` block: CORS is answered by the API from CORS_ALLOWED_ORIGINS (ADR 021), so
# preflights reach the function and there is exactly one CORS policy, tested in Rust.
resource "aws_lambda_function_url" "this" {
  # checkov:skip=CKV_AWS_258:Public clients cannot SigV4-sign; JWT validation is enforced in the application (docs/security.md).
  function_name      = aws_lambda_function.this.function_name
  authorization_type = "NONE"
}

# A public Function URL needs both statements in the function's resource policy
# (lambda:InvokeFunctionUrl and, since October 2025, lambda:InvokeFunction restricted to
# Function URL invocations); without them every request is answered 403 by AWS.
resource "aws_lambda_permission" "function_url" {
  # checkov:skip=CKV_AWS_301:Public invocation is limited to the Function URL with AuthType NONE (see above).
  statement_id           = "AllowPublicFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.this.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "function_url_invoke" {
  # checkov:skip=CKV_AWS_301:Restricted to invocations through the Function URL (invoked_via_function_url).
  statement_id             = "AllowPublicInvokeViaFunctionUrl"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.this.function_name
  principal                = "*"
  invoked_via_function_url = true
}
