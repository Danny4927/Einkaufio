# ADR 024: Server-side deletion of the Cognito user on account deletion

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 002 (Cognito), ADR 014 (async ports), ADR 018 (account deletion policy), ADR 021 (composition root), ADR 022 (workload permissions boundary)
- Amends: ADR 018 (the Cognito user is no longer a client step), ADR 014 (one object-safe port)

## Context

`DELETE /api/me` (ADR 018) removed the caller's application data but left the Cognito user (e-mail address, `sub`, password hash, MFA settings) in the user pool. The account and privacy pages told users to ask the operator, which does not meet the GDPR erasure requirement of roadmap D2 as self-service. Two ways to remove the user exist:

- **Client:** Cognito `DeleteUser` with the user's access token. The token needs the scope `aws.cognito.signin.user.admin`, which also lets any holder of the token change the user's attributes, e-mail address and MFA settings directly at Cognito, bypassing the API. The client must call it after `DELETE /api/me`; a closed tab between the two calls leaves the user behind, and nothing on the server can tell.
- **Server:** `AdminDeleteUser` from the Lambda execution role, after the data deletion, in the same request.

## Decision

- **Server-side deletion.** `DeleteAccount` calls a new application port `IdentityAccountDeleter::delete_identity(principal)` as its **last** step, only after every data step (households, memberships, personal lists, invitations, profile) succeeded. The public app client keeps its scopes (`openid email profile`); `aws.cognito.signin.user.admin` is not granted.
- **Idempotent, retryable.** `IdentityProviderError::NotFound` (user already gone) counts as done, like `NotFound` in the data steps. Any other failure maps to `AccountDataError::IdentityProviderUnavailable` → `503`. Because the data steps are idempotent and the identity still exists, the client repeats the request with the same access token and the deletion completes. Deleting the identity last means a failure never leaves a user who can no longer sign in to finish deleting their data.
- **Port shape.** The port returns a hand-written boxed future (`IdentityDeletion<'a>`) and is held as `Arc<dyn IdentityAccountDeleter>` in `ApiState`. This is the dynamic dispatch ADR 014 reserved boxing for: the HTTP state stays generic over the repository only, and one allocation per account deletion is irrelevant. Repository ports stay statically dispatched. The default method fails closed (`Unavailable`); an `ApiState` built without a provider (`ApiState::new`) uses it, so account deletion answers `503` instead of reporting success while the user remains.
- **Cognito adapter** (`adapters::cognito`, cargo feature `cognito`, enabled by the API's `lambda` feature): `AdminDeleteUser` with `UserPoolId` from `COGNITO_USER_POOL_ID` (validated at startup) and `Username` = the verified access-token `sub`. Cognito accepts a local user's `sub` in place of the user name; this pool has only local users (`supported_identity_providers = ["COGNITO"]`) and signs in with the e-mail alias, whose generated user names are the `sub`. So no `ListUsers`/`AdminGetUser` lookup is needed. `UserNotFoundException` → `NotFound`; throttling, outages, `NotAuthorized`/`AccessDenied` (missing permission) and `ResourceNotFound` (wrong pool) → `Unavailable` (fail closed). The SDK is built like the DynamoDB SDK: no default features, the shared rustls/ring client `aws_https::https_client()` (moved out of the DynamoDB module so both SDKs use it), the execution-role session credentials. The adapter logs nothing; the SDK redacts `Username` in its `Debug` output.
- **IAM.** The execution role (`modules/lambda_api`) gets exactly `cognito-idp:AdminDeleteUser` on the one pool ARN (`cognito_user_pool_arn`, validated as a single pool ARN). The workload permissions boundary (`modules/github_oidc`, ADR 022) allows the same action on `Environment`-tagged pools of its environment, because pool ARNs carry generated ids; the effective permission is the intersection, i.e. the one pool.
- **Web client.** After `DELETE /api/me` returns `204`, the account page signs out **locally** (`AuthService.signOutLocally`: tokens, return URL, pending invitation and the service-worker data cache are cleared, then the app navigates home). It does not redirect to the hosted-UI `/logout` endpoint: the user no longer exists, and a hosted-UI round trip for a deleted user is not needed to end the local session. The pages no longer say that the sign-in account remains.
- **Tests.** Application unit tests prove the order (identity after the profile), that a failing data step leaves the identity untouched, `NotFound` idempotency, the retry after an outage and the fail-closed default. The in-memory provider (`in_memory_identity`, test-support) backs the route tests (identity deleted only for the caller, `503` then `204` on retry, `503` without a provider). The Cognito adapter is tested against a fake HTTP connector: request target and body (`UserPoolId`, `Username` = `sub`), `UserNotFoundException` → `NotFound`, every other error → `Unavailable` (`make test-workspace` runs them; no AWS access needed).

## Consequences

- Account deletion removes everything the operator holds about the user except CloudWatch logs (which never contain tokens) and backups within their retention (PITR, docs/runbooks/restore-dynamodb-pitr.md; documented in the privacy notice once the operator fills in retention).
- Access tokens are verified locally (JWKS), so an access token issued before the deletion stays valid until it expires (at most 60 minutes). The client discards it immediately; a leaked token could recreate a profile or lists for an identity that no longer exists until expiry. This is accepted: a per-request revocation check against Cognito would add latency and cost to every request for a narrow window.
- A real `AdminDeleteUser` call against a deployed pool is not observed yet; it becomes evidence with the first dev deployment (roadmap A8/D2). Until then the IAM statements and the `sub`-as-user-name behaviour rest on the AWS API documentation and Terraform validation.
- The bootstrap root must be re-applied for the boundary change before the dev root's execution role can use the permission.

## Alternatives

- **Client-side `DeleteUser` with `aws.cognito.signin.user.admin`:** no server IAM permission, but widens every access token to self-service attribute and MFA changes at Cognito and cannot guarantee that the second call happens. Rejected.
- **Delete the identity first, then the data:** a failure after the identity step leaves data that nobody can sign in to delete. Rejected.
- **Asynchronous deletion (queue or stream):** decouples Cognito outages from the request, but adds infrastructure and an eventual-consistency window for no current need. Rejected for v1.
- **Look up the user with `ListUsers` (filter `sub`) before deleting:** needed only for pools whose user names differ from the `sub` (for example federated users); it would also let the role enumerate the pool. Not needed for this pool; revisit if a federated identity provider is added.
- **Make `ApiState` generic over an identity type:** keeps static dispatch but adds a type parameter to every handler and route for one call site. Rejected.
