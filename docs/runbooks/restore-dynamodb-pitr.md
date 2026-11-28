# Runbook: DynamoDB restore with point-in-time recovery (PITR)

Status: prepared, restore test not yet executed (roadmap D4). PITR is enabled on every
table (`modules/dynamodb_table`), retention 35 days.

## Decision

PITR is the backup mechanism for v1: continuous, no schedule to maintain, restores to any
second in the last 35 days. On-demand backups are taken additionally before risky manual
operations. A restore always creates a **new table**; the API is then pointed at it.

## Restore procedure (administrator credentials, change window)

1. **Stop writes**: set the API function's reserved concurrency to 0 (emergency stop,
   deployment runbook). Note the time.
2. **Choose the restore time** (UTC, before the incident) and restore:
   `aws dynamodb restore-table-to-point-in-time --source-table-name einkaufio-<env>-main
   --target-table-name einkaufio-<env>-main-restored-<yyyymmddhhmm> --restore-date-time <time>`.
   Wait until the table is `ACTIVE`.
3. **Verify**: item count and a sample of known lists for an internal test account. Compare
   with expectations from the incident timeline; do not export personal data to inspect it.
4. **Switch Terraform to the restored table**, because restored tables carry no PITR,
   deletion protection or tags:
   - `terraform state rm module.app.module.table.aws_dynamodb_table.this`
   - in a reviewed PR, set `table_name = "einkaufio-<env>-main-restored-<yyyymmddhhmm>"` in
     the environment root and add an `import` block for
     `module.app.module.table.aws_dynamodb_table.this` with that table name;
   - the plan must show the import, PITR/deletion protection/tags being set and the Lambda
     `TABLE_NAME` change, nothing else; apply through the normal pipeline.
5. **Resume**: the apply restores reserved concurrency; run the smoke test.
6. **Old table**: keep it (deletion protection on) until the incident review is closed;
   then delete it deliberately.

## Restore test (evidence for D4)

Run steps 2-3 in dev against a timestamp a few minutes old, record duration, item counts
and the command output (without personal data) in the PR that checks off D4, then delete
the restored dev table.
