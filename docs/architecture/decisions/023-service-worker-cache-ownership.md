# ADR 023: Service-worker cache ownership on shared devices

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 007 (web hosting), ADR 020 (web client auth); amends ADR 020's "nothing in `localStorage`"

## Context

The PWA (roadmap D1) caches `GET /api/lists`, `/api/lists/*/sync` and `/api/households` in an
Angular service-worker data group (`ngsw-config.json`, `freshness`, 5 s timeout, 1 day). The
service worker keys these entries by URL only; it cannot see who sent the request. Tokens live in
`sessionStorage` (ADR 020) and disappear when the tab closes, but Cache Storage does not. Purging
only on explicit sign-out or an API 401 left a gap: user A closes the tab, user B signs in on the
same browser profile while offline or on a slow network, and the service worker answers B's list
read from A's cached response.

## Decision

The cached API reads belong to exactly one verified subject at a time (`core/pwa/data-cache.ts`,
used only by `AuthService`):

- **Owner marker.** `localStorage["einkaufio.cacheOwner"]` holds the hex SHA-256 digest of a fixed
  prefix and the `sub` of the library's validated ID token. It is not a secret and never contains
  a token or the plain subject. `sessionStorage` is unsuitable because it is gone exactly when the
  marker is needed (the next tab).
- **Claim on a session.** When `initialize()` restores a session or completes a callback, the
  cache is kept only if the marker equals the digest of the current `sub`; otherwise the data
  caches are purged and the new marker recorded. `initialize()` resolves only after that, and the
  route guard awaits it, so no guarded page reads the cache before it is claimed. A later
  library transition to authenticated claims the cache the same way.
- **Release when nobody is signed in.** The marker is removed first and the data caches are
  purged when `initialize()` finds no session or the callback fails, before every `authorize()`
  redirect, on sign-out, on an API 401 (`expireSession`) and when the library reports the session
  ended (silent-renew failure).
- **Fail closed.** Without a subject, a digest (`crypto.subtle`), a working `localStorage` or a
  successful purge no owner is recorded, so the next claim purges again. Only caches whose name
  contains `:data:` are removed; the app shell stays.

## Consequences

- Reloading or opening a new tab as the same user keeps offline reads; any other user starts from
  an empty data cache.
- Two different users signed in concurrently in tabs of the same browser profile still share one
  URL-keyed cache: the last sign-in purges and claims it, but the other tab can repopulate it.
  This is accepted; separate browser profiles or devices are the supported way to share a device
  concurrently. Making the cache key user-scoped (an extra query parameter) would need contract
  and backend changes and was not justified for this residual case.
- Purging on every signed-out start and before every sign-in discards offline reads that a
  signed-out user cannot use anyway.
- E2E tests run against the dev server without a service worker; they seed Cache Storage the way
  ngsw names its data caches and verify the purge and marker behaviour. The real ngsw cache names
  are only observed in production builds.

## Alternatives

- **Purge only on sign-out/401 (previous state):** misses closed tabs and expired sessions.
- **Marker in `sessionStorage`:** lost with the tab, so the next user could never be detected.
- **Store the plain `sub`:** unnecessary disclosure of a stable identifier in `localStorage`.
- **No API data group:** removes offline reads (D1) altogether.
- **User-scoped cache URLs:** robust for concurrent users but couples the HTTP contract to a
  client cache detail.
