# Runbook: deployment, smoke test and rollback

Status: prepared (roadmap A3, A8, D3; ADR 022). Not yet executed against AWS.

## Normal flow

1. Merge to `main` starts **Deploy dev**: build job (`make lambda-build`, `make web-build`,
   artifact `release-<sha>` with `SHA256SUMS`), then deploy job in environment `dev`:
   fresh plan, apply, `/config.json` from `terraform output web_runtime_config`, asset
   upload, CloudFront invalidation, smoke test.
2. **Deploy prod** (Actions → Deploy prod → Run workflow on `main`) takes the run ID of a
   successful Deploy dev run. It publishes the prod plan summary, waits for the `prod`
   approval, re-plans, aborts if the change set differs from the reviewed one, applies the
   same artifact and smoke-tests prod.

## Smoke test

`scripts/smoke_test.py` (stdlib; unit-tested in `tests/scripts/`) checks: `/health`;
`/api/lists` without a token is 401 with a Bearer challenge (503 means the verifier is not
wired); CORS preflight granted exactly to the web origin and not to a foreign origin; with a
token, create → list (following `nextCursor`) → delete of a temporary `smoke-<run>-*` list;
the web index and `/config.json` pointing at the API. Run manually:

```sh
SMOKE_API_BASE_URL=$(terraform -chdir=infra/terraform/environments/dev output -raw api_base_url) \
SMOKE_WEB_ORIGIN=$(terraform -chdir=infra/terraform/environments/dev output -raw web_origin) \
SMOKE_REQUIRE_AUTH=0 python3 scripts/smoke_test.py
```

A failed smoke test fails the deployment job; the environment then runs the new version.
Decide within minutes: fix forward or roll back.

## Rollback

The data model has no migrations yet, so rolling back code is safe. Revisit this section
when the first stored-data migration is introduced (rollback may then need a compatible
reader).

- **Preferred: promote the previous release.** Find the last successful Deploy dev run of
  the previous good commit (its `release-<sha>` artifact is kept 90 days).
  - prod: run **Deploy prod** with that run ID. The plan shows the Lambda code and any
    infrastructure difference back to that commit; approve, apply, smoke test.
  - dev: re-run that Deploy dev run's `deploy` job ("Re-run jobs"), which applies its own
    commit and artifact.
- **Revert in git**: `git revert <bad-commit>` via PR; the merge deploys dev; promote to prod.
- **Web only**: re-running a deploy uploads the previous bundle and config and invalidates
  CloudFront; old hashed bundles stay in the bucket, so open sessions keep working.
- **Emergency stop** (abuse, runaway cost): an administrator sets the function's reserved
  concurrency to 0 in the console or CLI. This is drift; the next apply restores the
  Terraform value. Record it in the incident log (docs/runbooks/incident-response.md).

Never roll back by editing resources by hand except for the emergency stop.
