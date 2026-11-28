# Runbook: Terraform state recovery

Status: prepared, recovery test not yet executed (roadmap D4). State lives in the
bootstrap bucket (versioned, SSE-S3, TLS-only, `prevent_destroy`) under
`einkaufio/<root>/terraform.tfstate`, locked by `<key>.tflock` (S3 native locking).

## Stale lock

A cancelled job can leave `<key>.tflock`. Confirm no workflow for that environment is
running (Actions, concurrency group `deploy-<env>`), then
`terraform force-unlock <lock-id>` with the ID from the error message. Never delete the
lock while a job runs.

## Corrupted or wrong state

1. Stop deployments (disable the deploy workflow or cancel queued runs).
2. List versions: `aws s3api list-object-versions --bucket <state-bucket> --prefix einkaufio/<env>/terraform.tfstate`.
3. Download the last good version (`get-object --version-id`), inspect `serial`/`lineage`
   and resources with `terraform show <file>` locally.
4. Restore it by copying that version over the current object
   (`aws s3api copy-object --copy-source <bucket>/<key>?versionId=<id>`), which keeps the
   history.
5. `terraform plan` (read-only) must show no unexpected changes before deployments resume.

## Lost state

If state is irrecoverable, recreate it by importing: `terraform import` (or `import`
blocks) for every resource in `modules/app_stack`, then plan until it shows no changes.
Resource names are deterministic (`einkaufio-<env>-*`), which makes this possible.

## Recovery test (evidence for D4)

In dev: download the current state version, apply a harmless tag change, restore the
previous version as above, and show that plan reports the tag change again. Record the
output in the PR that checks off D4.
