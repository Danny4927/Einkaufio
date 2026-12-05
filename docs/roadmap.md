# Einkaufio – Implementation roadmap

This file is the single implementation-progress source of truth. Work is organised as vertical delivery phases (ADR 013) plus one continuous quality-gate track.

## Delivery rules

- Deliver vertical slices: each phase ends with a user-visible capability running in a deployed environment, not with a finished layer.
- Retire the largest technical unknowns (persistence transactions, Cognito in the PWA, Lambda/Function URL, CloudFront) before broadening feature scope.
- Use DDD and hexagonal architecture; keep DynamoDB-specific types and key design inside the DynamoDB adapter.
- Every work item has acceptance criteria and a verification plan before implementation (see `docs/quality-engineering.md`).
- Mark an item done only with objective evidence: CI output, screenshots/visual diffs for UI, Terraform plan/apply output and smoke-test results where relevant. Code inspection or an unverified claim is not evidence.
- Frontend UI changes require visual regression coverage or a documented reason why the change cannot be meaningfully screenshot-tested.
- Create one GitHub issue per independently deliverable work item and link it next to the item here when it is scheduled.
- Keep this file in sync with the code in the same PR that changes implementation state. Do not create parallel progress trackers.

## Current state (2026-12-04)

- **Done:** monorepo layout, Rust workspace crates, architecture checker with negative fixture tests, CI (backend fmt/Clippy/tests/architecture, DynamoDB Local contracts, cargo-deny, Angular lint/unit/build + Playwright E2E with pixel-baseline checks (baseline review open), Terraform fmt/validate/Checkov, yamllint + Redocly lint + oasdiff breaking-change check, gitleaks, agent-config check; cargo-mutants mutation gate on domain/application (green in CI on PR #22, job `backend / mutants`)), personal-list, item, reorder, pagination, sync, profile, household, membership and invitation use cases with HTTP routes and OpenAPI, the authorization matrix, account deletion and data export, the DynamoDB single-table adapter for every repository port (ADR 019; contract suite and race tests green in CI on PR #18, job `backend / dynamodb-local-contracts`), the Angular PWA (sign-in, lists, editor, households, invitations, account, legal pages, offline reads) and server-side Cognito user deletion on account deletion (ADR 024).
- **Prepared, not applied:** Lambda entry point and composition root (A4, ADR 021, verified locally incl. aarch64 build), GitHub OIDC plan/deploy roles, PR plan, dev deploy and prod promotion workflows with smoke test (A3, A8, D3, ADR 022), recovery and incident runbooks (D4). No AWS resource has been provisioned yet.
- **Implication:** no request has yet travelled browser → API → database in AWS. The remaining Phase A items (A1–A3, A7, A8) close that gap; most other open items wait for a deployed environment or human review (visual baselines, operator data for D2).

## v1 product scope

- Required accounts and sign-in.
- Personal shopping lists with item create/update/delete/check/reorder.
- Collaboration: households with owner/member roles and multiple household-owned lists, joined via secure invitation links.
- Version-based polling (15 seconds while the list view is visible).
- Responsive, installable Angular PWA.
- Platform-neutral API that supports a future Android client.
- Backend persistence isolated behind ports so DynamoDB can be replaced.
- Privacy basics required for an EU deployment (account deletion, data export, privacy notice).

**Scope decision (ADR 015):** v1 collaboration is household-based. Explicit sharing of individual personal lists and personal-list invitations are deferred to v1.x.

## Initial product limits (configurable)

- 10 members per household.
- 20 lists per household.
- 100 active items per list.
- 5 simultaneously valid invitations per resource.
- Invitation lifetime default 7 days, maximum 30 days.
- Invitation maxUses default 5, maximum 10.

These are initial product/abuse-control limits, not permanent technical constraints.

## Phase A – Walking skeleton (dev)

Goal: the thinnest end-to-end path, deployed to dev without manual console steps.

**Exit criterion:** a user signs in to the deployed dev PWA, creates a personal list and sees it after reload; an automated smoke test against dev proves the same path and runs in the deploy workflow.

- [ ] **A1 Terraform state and dev root:** bootstrap root for a protected S3 state bucket (versioning, encryption, public access blocked, S3 native locking); migrate bootstrap state; dev root with its own state key. Pin Terraform/provider versions and commit the provider lock file. *Prepared (code, lock file, runbook `docs/runbooks/terraform-bootstrap.md`); not applied, state not migrated.*
- [ ] **A2 Minimal dev infrastructure:** modules for DynamoDB PK/SK table, Cognito User Pool + public app client, ARM64 Lambda custom runtime + Function URL, private S3 + CloudFront/OAC, least-privilege Lambda IAM, log retention. Set reserved Lambda concurrency from the start as the first cost/abuse guard. *Prepared as Terraform modules + dev root (validated, scanned); not applied.*
- [ ] **A3 GitHub OIDC and deploy workflow:** OIDC role(s) with least privilege (separate plan/apply where practical), PR plan workflow, dev apply, build of Rust Lambda artifact and Angular assets, commit SHA recorded on the deployment. *Prepared (ADR 022), not applied: `modules/github_oidc` (instantiated in `bootstrap/ci.tf`) with the OIDC provider, a read-only plan role (PRs and main, metadata/state reads only, plans with `-lock=false`) and one deploy role per GitHub environment (subject `environment:<env>`, writes limited to `einkaufio-<env>-*`, the env's state key, `Environment`-tagged pools/distributions and roles carrying the env's permissions boundary); `terraform-plan.yml` (summary of addresses/actions as artifact), `deploy-dev.yml` (build `release-<sha>` with SHA256SUMS once, then reusable `deploy-environment.yml`: verify, fresh plan, apply, `/config.json` from Terraform, asset upload, CloudFront invalidation, smoke test, commit SHA on the Lambda description/`CommitSha` tag and in the run summary). Setup: `docs/runbooks/ci-cd-setup.md`. Open: bootstrap apply, GitHub environments/variables, first plan and deploy run as evidence.*
- [x] **A4 Lambda entry point and composition root:** Lambda binary wiring `ApiState::from_cognito_env`, the DynamoDB adapter and an ID generator; abort startup on configuration errors; exact-origin CORS for the CloudFront domain. *Done (ADR 021): `einkaufio-api` binary behind feature `lambda` (`lambda_http`, API Gateway v2 payload); `RuntimeConfig` validates Lambda runtime vars, region/credentials, `TABLE_NAME`, Cognito pool/client (via `ApiState::from_cognito_config`, which `from_cognito_env` delegates to), `CORS_ALLOWED_ORIGINS`, `PUBLIC_APP_BASE_URL` and bounded rate limits, exiting with status 1 and a value-free JSON log line on any error; `compose` wires `RandomIdGenerator` (UUIDv4), invitation token generator/hasher/clock, token bucket and `HouseholdServices`; API-owned exact-origin CORS (Function URL CORS removed); `make lambda-build` (cargo-zigbuild, aarch64, deterministic zip). Evidence: config/CORS/composition unit tests (`cargo test -p einkaufio-api`), `make check`, aarch64 build, startup against a mock Lambda Runtime API (health 200, 401 with Bearer challenge, preflight granted only to the configured origin). Terraform `modules/lambda_api` sets the environment from typed inputs and adds the two Function URL invoke permissions. A real cold start in AWS is A8 evidence.*
- [x] **A5 DynamoDB adapter for personal lists:** implements the list port (create with owner index, list accessible lists, rename, delete with item cascade) with access resolution and atomic enforcement per ADR 015, using conditional writes/transactions; passes the shared list contract suite against DynamoDB Local or an equivalent in CI, plus adapter-specific transaction/conditional-write tests. *Implemented (ADR 019, `adapters/src/dynamodb/`, feature `dynamodb`): optimistic read → decide → conditional `TransactWriteItems` with re-read classification, owner/membership guards, mark-then-sweep deletion; `make test-dynamodb` passes locally against DynamoDB Local 1.25.1 (unit tests, all shared contracts, race tests, orphan-free deletion scan). CI job `backend-dynamodb` (service `amazon/dynamodb-local:3.3.2`) added; green on PR #18 (`backend / dynamodb-local-contracts`). Client construction (region, credentials, `dynamodb::https_client()`) belongs to A4.*
- [x] **A6 HTTP routes for personal lists:** create/list, `PATCH /api/lists/{listId}` (body `expectedVersion`) and `DELETE /api/lists/{listId}?expectedVersion=` with 401/403/404/409 route tests against the in-memory adapter, aligned with OpenAPI.
- [ ] **A7 Angular sign-in and list overview:** Cognito hosted UI or SDK flow (Authorization Code + PKCE), token handling per `docs/security.md`, protected routes, list overview with create; Playwright E2E with reviewed visual baselines for signed-out, empty and populated states. *Implemented in `apps/web` (ADR 020): `angular-auth-oidc-client` code flow + PKCE, tokens in sessionStorage only, interceptor limited to `${apiBaseUrl}/api/`, 401 ends the session, safe return URLs, validated runtime `/config.json`, guarded routes, typed `ListsApiService`, overview with create/pagination/error states; unit tests (vitest) and Playwright E2E against a mocked IdP (real RS256 ID tokens, PKCE verified) and mocked API on desktop and mobile; `toHaveScreenshot` baselines generated in the agent's Linux sandbox. Open: human review of the baselines and first CI run against them, verification against a real Cognito pool (needs A2: discovery, refresh-token rotation, `/logout` URL), config.json written by the deployment (A3).*
- [ ] **A8 Deployed smoke test:** automated smoke test against dev (health, authenticated create/list) run by the deploy workflow; documented rollback. *Prepared: `scripts/smoke_test.py` (health, 401 fail-closed check, CORS grant/deny, authenticated create → list with pagination → delete, web index and `/config.json`; unit-tested against a fake deployment in `tests/scripts/`), run by `deploy-environment.yml` with a dev test user signed in through IAM-authorized `ADMIN_USER_PASSWORD_AUTH`; rollback in `docs/runbooks/deployment-and-rollback.md`. Open: first run against dev.*
- Evidence: Terraform plan/apply output, deploy run linked to commit, smoke-test output, contract-test report for the DynamoDB adapter, Playwright report and screenshots.

## Phase B – Single-user shopping

Goal: one user can do a complete shop with the list open on two devices.

**Exit criterion:** deployed dev E2E test edits a list on two browser contexts; changes appear on the other within one polling interval; a stale write yields a visible 409 conflict instead of silent overwrite.

- [x] **B1 DynamoDB adapter for items:** implements the item port (add, update details, check/uncheck, delete) with atomic parent-list version updates, 100-active-item limit and unique positions; passes the shared item contract suite plus concurrency tests. *Implemented (ADR 019): positions, item versions and change versions live in an item index on the list metadata, so limit, unique positions and reorder are single-record conditions; concurrent same-version adds commit once, concurrent checks of different items all commit with distinct list versions. CI green on PR #18 with A5.*
- [x] **B2 Item reorder use case:** domain/application/contract tests, then adapter and route. *Done: domain (`ItemOrder`, `ShoppingItem::move_to`), `ReorderShoppingItems` use case, `reorder_items` port, in-memory adapter and `run_item_reorder_contract`; DynamoDB adapter (one metadata write even for a 100-item reversal, ADR 019), contracts green in CI on PR #18; HTTP route `PUT /api/lists/{listId}/item-order`.*
- [x] **B3 List detail query and cursor-based pagination** for lists and items. *Done: `PageSize` (1–100, default 50)/opaque `PageCursor`, `PageAccessibleLists`/`PageShoppingItems` use cases, `list_accessible_page`/`list_items_page` ports, in-memory adapter and `run_pagination_contract`; DynamoDB adapter (opaque list-bound cursors, ADR 019), contracts green in CI on PR #18; HTTP `limit`/`cursor` on `GET /api/lists` and `GET /api/lists/{listId}/items`. The list detail is the snapshot of `GET /api/lists/{listId}/sync` (list summary with version plus all items, B5), which the editor uses; the contract has no separate `GET /api/lists/{listId}`.*
- [x] **B4 Item HTTP routes** with authorization and concurrency contract tests. *Add, page, `PATCH` (check/uncheck or details), delete and reorder routes; route tests cover 401/403/404/409/400 and parallel same-version writes.*
- [x] **B5 Version-based sync endpoint** (`/api/lists/{listId}/sync`). *Done: `ListSync` (snapshot or changes since version N with tombstones), `SyncShoppingList` use case, `sync_list` port, in-memory adapter and `run_sync_contract`/`run_shared_query_contract`; DynamoDB adapter (tombstone records, consistent metadata-sandwich read, ADR 019), contracts green in CI on PR #18; HTTP route `GET /api/lists/{listId}/sync?since=` and OpenAPI.*
- [ ] **B6 Angular list editor:** item interactions, optimistic UI with 409 conflict handling, poll only the visible active list every 15 seconds, pause in background tabs, refresh on focus/reconnect; visual baselines for open/completed/empty/error states and mobile/desktop viewports. *Implemented in `apps/web` (ADR 020): add/edit/check/delete/reorder with pending operations projected over the confirmed state, serial requests, 409 or vanished item reloads a snapshot with a notice, other failures roll back one change; `sync?since=` every 15 s only while visible and online, immediate refresh on visibility/focus/online, stops when leaving the editor; unit tests plus Playwright E2E (other-client changes, conflict, rollback, fake-clock polling and hidden-tab pause) and baselines for open/completed/empty/error on desktop and mobile. Open: human baseline review and first CI run, multi-browser-context test against the real API once deployed.*
- [x] **B7 Profile:** `/api/me` create/read/update via a profile use case and repository port. *Done: `UserProfile`/`DisplayName` domain, `CreateProfile`/`GetProfile`/`UpdateProfile`, `ProfileRepository` port, in-memory adapter and `run_profile_contract`; DynamoDB adapter (ADR 019), contracts green in CI on PR #18; `GET`/`PUT /api/me` (PUT creates without, updates with `expectedVersion`) and OpenAPI.*
- [ ] **B8 Abuse controls:** request-size and input limits, application-level throttling per principal; CloudWatch alarms for Lambda errors/throttles and DynamoDB throttling; AWS Budget notification. *Alarms/budget prepared in `modules/monitoring` (not applied); 16 KiB body limit (413), domain input limits and per-principal throttling (`RateLimiter` port, in-process token bucket, 429 with `Retry-After`, ADR 016) done; reserved concurrency is set by `modules/lambda_api` (dev 5, prod 10) and the token-bucket budget is configurable through `RATE_LIMIT_*` (ADR 021).*
- Evidence: adapter contract and concurrency test reports, API contract tests, multi-client Playwright test, browser visibility test, visual regression report, alarm/budget configuration in Terraform plan.

## Phase C – Access model and collaboration

Goal: two users collaborate on household lists through an invitation link.

**Exit criterion:** user A creates a household and invitation, user B accepts it in another browser and both edit the same household list; the authorization matrix (owner/member/non-member/unauthenticated) passes for every endpoint.

- [x] **C1 Access-model ADR (before any household code):** ADR 015 decides access through personal ownership or household membership, defers explicit list sharing to v1.x, defines the Administrator/Contributor rule table and sketches DynamoDB access patterns. List/item ports take a `ListAccessRequest` (principal + required permission); `list_personal_for_owner` became `list_accessible`; contract scenarios include `run_shared_access_contract`. Evidence: `make test-workspace` and `make check` output in the implementing PR.
- [x] **C2 Households:** create/list/get/rename, membership model, household-owned lists, owner/member policies, per-user household limit; add the household-membership path to adapter access resolution (ADR 015) and pass `run_shared_access_contract` via real household membership in every adapter. *Domain/application/in-memory adapter done (ADR 017): `ListOwner` personal/household, household rule table, any member creates lists, limits 10 members / 20 lists / 5 households per user; `SharedListFixture` stand-in removed, shared contracts and API route tests use real membership; `run_household_contract`. HTTP routes done (ADR 018): `GET/POST /api/households`, `GET/PATCH/DELETE /api/households/{id}`, `POST /api/households/{id}/lists`; list responses carry `type`/`householdId`; OpenAPI aligned. DynamoDB adapter implemented (ADR 019): membership guards, `memberCount` with the household version, per-user household and per-household list counters with bound conditions; `run_household_contract`/`run_shared_access_contract` and a concurrent-creation limit test pass against DynamoDB Local, green in CI on PR #18.*
- [x] **C3 Membership lifecycle:** leave household, owner transfer before owner departure, bounded deletion/cascade strategy with tests. *Domain/application/in-memory adapter done: leave, owner removal of members, transfer (owner cannot leave first), delete with mark-then-sweep strategy for DynamoDB (ADR 017); `run_membership_lifecycle_contract` and concurrent-transfer test. HTTP routes done (ADR 018): `GET .../members`, `DELETE .../members/{userId}?expectedVersion=`, `POST .../leave`, `POST .../transfer-ownership`; route tests for loss of list access, owner protection and version conflicts. DynamoDB implemented (ADR 019): mark transaction ends all memberships and frees limit slots, then an idempotent, resumable batched sweep; `run_membership_lifecycle_contract`, concurrent transfers and an orphan-free table scan pass against DynamoDB Local, green in CI on PR #18.*
- [x] **C4 Invitations:** ≥256-bit random tokens, store hash only, atomic use count/revocation/expiry, authenticated acceptance, limits from "Initial product limits", stable HTTPS URLs compatible with Android App Links, web route with fallback. *Done in domain/application/adapters: token generator/SHA-256 hasher/clock ports with `ring` adapters (ADR 017), hash-only repository port, redacted `Debug`, atomic acceptance, 5 valid invitations, lifetime 7d default/30d max, maxUses 5/10; `run_invitation_contract` plus race tests (concurrent acceptance, same-user acceptance, member limit, revoke vs accept). HTTP routes done (ADR 018): `GET/POST /api/households/{id}/invites`, `DELETE .../invites/{inviteId}`, `POST /api/invites/accept` (token in the body only); the creation response returns the token once with `Cache-Control: no-store` and a stable URL `{PUBLIC_APP_BASE_URL}/invite#token=…` (token in the fragment, validated HTTPS base URL); one identical `410` for every unusable token; route tests for limits, revocation and concurrent acceptance. The authorization matrix (every documented endpoint × unauthenticated/outsider/member/owner, guarded against OpenAPI drift) is in `route_tests/authorization_matrix.rs`. DynamoDB conditional transactions implemented (ADR 019): use count/revocation conditions, valid-invitation limit serialized by `INVITE_REV`; `run_invitation_contract` and all four race tests pass against DynamoDB Local, green in CI on PR #18. `PUBLIC_APP_BASE_URL` is wired (Terraform passes the CloudFront origin, validated at startup, ADR 021); the web route `/invite` is done with C6. Android App Links (`assetlinks.json`) belong to the Android milestone.*
- [ ] **C5 Explicit list sharing — deferred to v1.x (ADR 015).** Not part of v1; adds a Contributor access source via explicit list membership and personal-list invitations.
- [x] **C6 Angular household and invitation flows** with visual baselines. *Done: household list/create, detail with members, rename, leave, remove member, transfer ownership, delete (two-step confirmation, stale versions reload), household list creation, owner invitations (link shown once with copy button, list/revoke), `/invite` route (token taken from the fragment and removed from address bar/history before Angular starts, kept only in sessionStorage across sign-in, accepted after explicit confirmation, then cleared), overview split into personal and household lists; unit, Playwright and visual tests.*
- Evidence: authorization matrix report, transaction and race-condition tests (invitation use count), token security tests, invitation E2E flow, screenshot report.

## Phase D – Release readiness (prod)

Goal: v1 is live in production with recovery, privacy and cost under control.

**Exit criterion:** production deployed through the protected pipeline, smoke tests green, restore test performed, privacy requirements met, cost review signed off.

- [x] **D1 PWA:** installability, service worker, defined offline semantics (cached reads; no silent queuing of conflicting writes). *Done in the web client: manifest and icons, `@angular/service-worker` (production builds) prefetching the app shell, freshness data group for list/household GETs only (never `config.json`, IdP/auth or `/api/me`), cached reads owned by one verified subject (ADR 023: SHA-256 owner digest in localStorage, purged on owner mismatch, signed-out start, before sign-in, sign-out, 401 and failed silent renewal); offline banner, mutations disabled and writes rejected immediately while offline.*
- [ ] **D2 Privacy (GDPR):** account deletion including memberships/invitations, data export, privacy notice and imprint, documented data region and retention. *Done: `DeleteAccount` (owner of a household with other members must transfer first, `409` before anything is deleted; sole-member households deleted; memberships ended; personal lists, own invitations and profile removed; idempotent) and `ExportAccountData` (profile, memberships, accessible lists with items) with `DELETE /api/me`, `GET /api/me/export` (ADR 018); fail-closed ports `ProfileRepository::delete_profile` and `InvitationRepository::delete_invitations_created_by` with `run_account_data_contract`, implemented in the DynamoDB adapter (creator references `USER#u / INVITE#hash`, ADR 019; green in CI on PR #18). Cognito user deletion (ADR 024): `DeleteAccount` ends with the fail-closed `IdentityAccountDeleter` port after every data step; the Cognito adapter calls `AdminDeleteUser` with the verified `sub` (feature `cognito`, tested against a fake HTTP connector), `UserNotFound` counts as done, other failures answer `503` and the request is repeatable; the execution role may only `cognito-idp:AdminDeleteUser` on its own pool (boundary: `Environment`-tagged pools). Web UI: account page with export download and account deletion (409 `owner_must_transfer_ownership` explained; local sign-out after deletion), privacy notice and imprint pages. Open: real operator data, data region and retention in the privacy notice and imprint (marked TODO), and a real `AdminDeleteUser` call against the deployed dev pool as evidence.*
- [ ] **D3 Prod environment:** prod Terraform root/state key, protected production apply with environment approval and a fresh plan, production promotion of the same artifacts as dev. *Prepared (ADR 022), not applied: `environments/prod` (state key `einkaufio/prod/terraform.tfstate`, lock file, deletion protection, no localhost origins) shares `modules/app_stack` with dev; `deploy-prod.yml` accepts only a successful Deploy dev run of main, publishes a read-only plan for review, then the `prod`-environment job (required reviewers) re-plans, refuses unless the change set equals the reviewed one, applies the same `release-<sha>` artifact and smoke-tests. Open: GitHub `prod` environment protection, branch protection, first promotion.*
- [ ] **D4 Backup and recovery:** PITR/backup decision, documented and executed restore test, incident runbook, Terraform state recovery test. *Prepared: PITR on every table (decision and procedure in `docs/runbooks/restore-dynamodb-pitr.md`, `table_name` override for switching to a restored table), `docs/runbooks/terraform-state-recovery.md`, `docs/runbooks/incident-response.md`. Open: executed restore test and state recovery test with evidence.*
- [ ] **D5 Cost and quota review** for the actual AWS account/region, including polling read volume measured in dev.
- [x] **D6 Accessibility and localisation check** of critical screens (keyboard use, contrast, UI language). *Done: axe-core (WCAG 2.1 A/AA) Playwright checks on home, legal, overview, editor, households, invitation link, account and offline screens; keyboard-only flows; contrast fixes; German UI with `lang="de"`.*
- Evidence: production deploy run, smoke-test report, restore evidence, cost review, privacy checklist, accessibility check results.

## Quality-gate track (continuous)

Items with a trigger are scheduled when the trigger is met, not before; they must not delay Phase A.

### Done

- [x] Root agent instructions, PR evidence/security template, Claude Code PreToolUse commit hook with deterministic fixture test (ADR 012).
- [x] `make check` / `make verify`; CI invokes the same Makefile targets.
- [x] CI: Rust fmt, Clippy (`-D warnings`), workspace tests, architecture checks.
- [x] CI: Angular production build, Playwright E2E and screenshot smoke capture with uploaded artifacts.
- [x] CI: Terraform fmt and validate for all roots.
- [x] CI: strict yamllint and Redocly OpenAPI lint (`make ci-contracts`); OpenAPI contract lives in `contracts/openapi`.
- [x] Architecture checker rejects forbidden crate edges, unregistered or missing crates; negative fixture tests prove the checker fails on violations.
- [x] Reusable repository contract suite (see "Completed foundations").
- [x] **Angular lint, unit tests in CI and import-boundary rules** — `make ci-web` runs `ng lint` (core/shared/features boundaries) and vitest unit tests for core services and feature components (A7).
- [x] **Terraform static security scan** (Checkov) with reviewed findings: `make terraform-scan` is part of `make ci-terraform` and the CI job `infrastructure / terraform-format-validate-scan` (`checkov==3.2.469`); findings and the manual review of the CI deploy policies in `docs/terraform-scan.md` (165 passed, 0 failed, 48 skipped).
- [x] **Secret scanning** in CI: gitleaks v8.30.1 over the full history (`make secret-scan`, job `security / gitleaks-secret-scan`, `.gitleaks.toml` extends the default rules); local run: 45 commits, no leaks.
- [x] **`cargo-deny`** policy (licenses, advisories, bans, sources), pinned (`cargo-deny@0.22.1` in the backend CI job). Passes with the DynamoDB and Cognito SDK graphs without new licenses (SDK default TLS features disabled, ADR 019/024).
- [x] **OpenAPI breaking-change detection** against the default branch: `make openapi-breaking` (oasdiff v1.37.0 vs `origin/main`, part of `make ci-contracts` and CI); ERR-level changes fail unless `info.version`'s major is raised. The contract of PR #18 is the baseline on main.
- [x] **Repository hygiene:** `LICENSE`, `CONTRIBUTING.md` and `docs/local-development.md` (local toolchain, DynamoDB Local, environment configuration).
- [x] **Mutation testing** (`cargo-mutants` 27.1.0, domain/application, `make mutants`, config `backend/.cargo/mutants.toml`) as PR gate — pulled forward because the domain/application code it protects is complete; only deployment and human-review evidence remains open in Phase B. *Done: CI job `backend / mutants` fails on any missed mutant and uploads `mutants-report`; local baseline 2026-12-04: 310 mutants, 188 caught, 122 unviable, 0 missed, ~90 s with 2 jobs. Green in CI on PR #22 ([job `backend / mutants`](https://github.com/Danny4927/Einkaufio/actions/runs/47442766144/job/145424490144), 0 missed).*

### Open

- [ ] **Pixel-baseline visual regression** (`toHaveScreenshot`) with reviewed baselines — *trigger:* first Angular feature screen (A7). *In place: 13 screens × desktop/mobile in `apps/web/tests/visual/__screenshots__` (Linux, 1% pixel tolerance), run by `make ci-web`. Baselines are recorded on the CI renderer by the label-triggered `visual-baselines.yml` workflow (PR #18, and `account`/`privacy` again on PR #19 after the ADR 024 text change). Open: human review of the recorded baselines.*
- [ ] **Publish Terraform plan summary as PR artifact** — *trigger:* A3. *Prepared: `terraform-plan.yml` + `scripts/plan_summary.py` (addresses and actions only, artifact `terraform-plan-summary-<env>`); open: first run once the plan role and variables exist.*
- [ ] **GitHub ruleset/branch protection:** PR required, no direct/force pushes, required checks for architecture/backend (incl. `backend / mutants`)/web/E2E/Terraform/contracts, protected production environment — *trigger:* CI check names stable after A3; must be in place before D3.
- [ ] **Path-aware CI orchestration** with safe dependency triggers — *trigger:* CI duration becomes a bottleneck.
- [ ] **Coverage threshold**, measured and ratcheted from a stable baseline — *trigger:* mutation testing baseline exists (2026-12-04, green in CI on PR #22); schedule when coverage tooling is chosen.
- [ ] **Agent review automation** (Claude Code GitHub Action): advisory only, least privilege, no secret exposure, findings visible on the PR; document cost and failure behaviour first — *trigger:* optional, after branch protection.
- [ ] **Hook runtime verification:** confirm the hook in `/hooks` and `/status` of a real Claude Code runtime with a disposable commit — low priority, environment-specific.

## Completed foundations (reference)

Detail of finished work that later phases rely on.

### Personal lists

- Domain types for list/user identifiers, validated list names and personal shopping lists; new lists start at version 1.
- Create (personal) plus access-scoped list, rename and delete use cases (`ListAccessibleLists`, `RenameShoppingList`, `DeleteShoppingList`) with validated `AggregateVersion`; rename/delete require Administer permission (ADR 015).
- Rename increments the version only on a real name change; stale expected versions conflict before no-op detection; version exhaustion is an explicit error; repeated delete returns `NotFound`.

### Items

- Item IDs and validated name, quantity, unit and note value objects; new items start unchecked at item version 1.
- Add (requires expected list version), update details (full replacement via `ItemDetails`), check/uncheck (idempotent) and delete (require expected item version).
- Item version tracks item changes; list version tracks list-wide changes. Check returns the updated item plus the new list version; add/delete return the new list version. Item version exhaustion fails with `VersionExhausted` without mutation; port defaults are fail-closed.

### Repository contract suite

- Shared scenarios provision their own fixtures and run against the application-owned ports; enable the adapters crate's `test-support` feature and invoke the list, item and shared-access contracts with fresh `ShoppingListRepository`/`ShoppingItemRepository` instances (plus a `SharedListFixture` for shared access).
- Lists: access-based listing (all owned lists, never foreign ones), duplicate create, non-disclosure to unauthorized actors, stale no-op rename, stale delete, version increments, repeated delete, item cascade on list deletion.
- Items: unauthorized actor, duplicate item ID, stale list/item versions, check/uncheck transitions, idempotent check, version semantics, 100-active-item limit, repository-assigned unique positions, repeated-delete `NotFound`. Capacity and ordering are verified through `list_items`, not adapter-only helpers.
- Shared access (ADR 015): contributors use list content but get `Forbidden` for rename/delete (also with stale versions), outsiders get `NotFound` everywhere, the requested permission is enforced generically and revocation applies on the next request. Lists are provisioned through the `SharedListFixture` test-support trait.
- Scenarios are async (ADR 014). The in-memory adapter serializes every operation behind one `Mutex` (`Send + Sync`); a multi-threaded test proves that parallel writers with the same expected version commit exactly once. It proves neither durability nor database transaction behaviour; the DynamoDB adapter runs every contract plus transaction/race tests against DynamoDB Local (`make test-dynamodb`, ADR 019).

### HTTP and authentication

- Axum router with public `/health` and personal-list create/list routes; protected routes return `503 authentication_unavailable` when no verifier is configured.
- Cognito access-token verification: JWKS caching, bounded and single-flight refresh, key rotation, refresh throttling, documented clock skew; deterministic tests for valid, bad-signature, invalid-claims, rotated-key, unknown-key, JWKS outage and concurrent cold-cache cases.
- `VerifiedActor` is crate-private and created only from verified claims; request DTOs cannot supply owner/actor identity.

## Future Android milestone (not v1)

- [ ] Validate product demand and select native stack (Kotlin + Jetpack Compose candidate).
- [ ] Cognito public-client flow with PKCE.
- [ ] Generate/consume API models from the same OpenAPI contract.
- [ ] Keystore-backed secure token storage.
- [ ] Android App Links for invitation URLs.
- [ ] Native navigation and Android share sheet.
- [ ] Reuse same backend authorization and domain rules.
- [ ] Android UI and integration tests.
- [ ] Decide push notifications only if polling is insufficient.
- Evidence: API compatibility tests, auth security review, Android UI/integration test reports and invitation App Links test on device/emulator.

## Definition of Done

Per work item:

- Acceptance criteria are met and evidence is linked in the PR.
- CI checks pass; no knowingly failing required check is waived silently.
- OpenAPI schema validates; breaking changes are reviewed.
- New endpoints have authorization tests for administrator/contributor/no access/unauthenticated (ADR 015).
- Domain/application behavior is tested without a live database; persistence adapter contract tests pass.
- Multi-record writes are atomic or have documented consistency semantics.
- UI changes have reviewed visual regression results; baseline changes are intentional and approved.
- No tokens/invite secrets appear in logs.
- Terraform plans are reviewed and cost-affecting resources understood.
- This roadmap reflects the new implementation state.

Per phase (additionally):

- The phase exit criterion is demonstrated in a deployed environment with linked evidence.
- Deployment, smoke test and rollback are documented.

Before production (Phase D): AWS pricing, free-tier eligibility, quotas and regional availability are verified for the target account.
