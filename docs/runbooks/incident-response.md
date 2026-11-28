# Runbook: incident response

Status: prepared (roadmap D4). Small team; one person is incident lead until handed over.

## Detection

CloudWatch alarms (Lambda errors/throttles, DynamoDB throttles) and the AWS Budget notify
`ALERT_EMAILS_JSON` through SNS. Failed deploy smoke tests and user reports are the other
signals.

## First 30 minutes

1. Open an incident note (time, symptoms, who is lead). Never paste tokens, invitation
   URLs, token hashes or personal data into it.
2. Assess impact: `/health`, smoke test (deployment runbook), Lambda logs in CloudWatch
   (JSON; no tokens are logged by design), DynamoDB metrics, recent deployments
   (`CommitSha` tag on the function, deploy run summaries).
3. Contain:
   - bad release → roll back (docs/runbooks/deployment-and-rollback.md);
   - abuse or cost spike → emergency stop (reserved concurrency 0);
   - data corruption → stop writes, then docs/runbooks/restore-dynamodb-pitr.md.

## Security incidents

- **Leaked AWS role use / suspicious CI run**: remove the GitHub environment's
  `AWS_DEPLOY_ROLE_ARN`, or detach the deploy role policy as an administrator; review
  CloudTrail for the role session names (`deploy-<env>-<run>`, `plan-*`).
- **Secret committed**: gitleaks fails the PR. Rotate the secret first, then remove it from
  history; never allowlist a real secret in `.gitleaks.toml`.
- **Invitation link leaked**: the household owner revokes the invitation
  (`DELETE /api/households/{id}/invites/{inviteId}`); tokens are single-purpose and stored
  only as hashes.
- **Account takeover**: an administrator signs the user out globally in Cognito
  (`admin-user-global-sign-out`) and disables the user; refresh tokens are revoked.
- **Smoke-test credentials exposed**: rotate the password and the dev environment secret.
- Personal-data breach: assess GDPR notification duties (72 hours) with the data
  controller.

## Close

Write a short review (timeline, cause, what detected it, follow-ups as GitHub issues),
remove temporary drift (re-apply Terraform), delete restored or temporary resources.
