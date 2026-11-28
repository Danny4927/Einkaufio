#!/usr/bin/env python3
"""Post-deployment smoke test (roadmap A8, docs/runbooks/deployment-and-rollback.md).

Checks a deployed environment through its public endpoints only:

1. `GET /health` answers 200 `{"status": "ok"}`.
2. `GET /api/lists` without a token answers 401 with `WWW-Authenticate: Bearer`
   (fail closed; a 503 would mean the Cognito verifier is not wired).
3. A CORS preflight from the web origin is granted exactly for that origin, and a foreign
   origin gets no grant.
4. With an access token: create a personal list, find it in `GET /api/lists` (following
   `nextCursor`), then delete it again with its version (no residue in the environment).
5. Optionally the web app: `/` serves HTML and `/config.json` points at this API.

Configuration comes from environment variables (never from arguments, so the token does not
appear in process listings):

- `SMOKE_API_BASE_URL` (required): API origin, e.g. the Lambda Function URL.
- `SMOKE_WEB_ORIGIN` (required): the web origin allowed by CORS.
- `SMOKE_ACCESS_TOKEN`: Cognito access token of the dedicated smoke-test user.
- `SMOKE_REQUIRE_AUTH`: `1` (default) fails when no token is given; `0` skips step 4.
- `SMOKE_WEB_URL`: base URL of the web app; step 5 is skipped when unset.
- `SMOKE_LIST_PREFIX`: name prefix of the temporary list (default `smoke`).

The token and response bodies are never printed. Exit status 0 means every check passed.
"""

from __future__ import annotations

import json
import os
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping

TIMEOUT_SECONDS = 15
MAX_LIST_PAGES = 20
FOREIGN_ORIGIN = "https://smoke-test-foreign-origin.invalid"


class SmokeFailure(Exception):
    """A check failed; the message never contains secrets."""


@dataclass
class Response:
    status: int
    headers: Mapping[str, str]
    body: bytes

    def json(self) -> Any:
        try:
            return json.loads(self.body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise SmokeFailure(f"response is not JSON (HTTP {self.status})") from error

    def header(self, name: str) -> str | None:
        lowered = name.lower()
        for key, value in self.headers.items():
            if key.lower() == lowered:
                return value
        return None


Transport = Callable[[str, str, Mapping[str, str], bytes | None], Response]


def urllib_transport(
    method: str, url: str, headers: Mapping[str, str], body: bytes | None
) -> Response:
    request = urllib.request.Request(url, data=body, method=method, headers=dict(headers))
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:  # noqa: S310
            return Response(response.status, dict(response.headers.items()), response.read())
    except urllib.error.HTTPError as error:
        return Response(error.code, dict(error.headers.items()), error.read())
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise SmokeFailure(f"{method} {redact_url(url)} failed: {type(error).__name__}") from error


def redact_url(url: str) -> str:
    """Drop query strings (they could carry ids or cursors) from log output."""
    parts = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def require_https(name: str, value: str) -> str:
    parts = urllib.parse.urlsplit(value)
    loopback = parts.hostname in {"localhost", "127.0.0.1"}
    if parts.scheme != "https" and not (parts.scheme == "http" and loopback):
        raise SmokeFailure(f"{name} must be an https URL")
    if parts.query or parts.fragment or parts.username or parts.password:
        raise SmokeFailure(f"{name} must not contain credentials, query or fragment")
    return value.rstrip("/")


@dataclass
class SmokeTest:
    api_base_url: str
    web_origin: str
    access_token: str | None = None
    require_auth: bool = True
    web_url: str | None = None
    list_prefix: str = "smoke"
    transport: Transport = urllib_transport
    passed: list[str] = field(default_factory=list)

    def request(
        self,
        method: str,
        path: str,
        *,
        headers: Mapping[str, str] | None = None,
        payload: Any = None,
        authenticated: bool = False,
        base: str | None = None,
    ) -> Response:
        all_headers = {"Accept": "application/json", **(headers or {})}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            all_headers["Content-Type"] = "application/json"
        if authenticated:
            if not self.access_token:
                raise SmokeFailure("authenticated request without access token")
            all_headers["Authorization"] = f"Bearer {self.access_token}"
        return self.transport(method, f"{base or self.api_base_url}{path}", all_headers, body)

    def check(self, name: str, condition: bool, detail: str) -> None:
        if not condition:
            raise SmokeFailure(f"{name}: {detail}")
        self.passed.append(name)
        print(f"PASS {name}")

    def run(self) -> None:
        self.check_health()
        self.check_unauthenticated()
        self.check_cors()
        if self.access_token:
            self.check_authenticated_create_list_delete()
        elif self.require_auth:
            raise SmokeFailure("SMOKE_ACCESS_TOKEN is required (set SMOKE_REQUIRE_AUTH=0 to skip)")
        else:
            print("SKIP authenticated create/list (no access token, SMOKE_REQUIRE_AUTH=0)")
        if self.web_url:
            self.check_web()

    def check_health(self) -> None:
        response = self.request("GET", "/health")
        self.check("health status", response.status == 200, f"HTTP {response.status}")
        self.check("health body", response.json() == {"status": "ok"}, "unexpected body")

    def check_unauthenticated(self) -> None:
        response = self.request("GET", "/api/lists")
        self.check(
            "unauthenticated request rejected",
            response.status == 401,
            f"expected 401, got HTTP {response.status}",
        )
        self.check(
            "bearer challenge",
            (response.header("WWW-Authenticate") or "").startswith("Bearer"),
            "missing WWW-Authenticate: Bearer",
        )

    def preflight(self, origin: str) -> Response:
        return self.request(
            "OPTIONS",
            "/api/lists",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )

    def check_cors(self) -> None:
        allowed = self.preflight(self.web_origin)
        self.check(
            "cors preflight from web origin",
            allowed.status in (200, 204)
            and allowed.header("Access-Control-Allow-Origin") == self.web_origin,
            f"HTTP {allowed.status}, origin not granted exactly",
        )
        foreign = self.preflight(FOREIGN_ORIGIN)
        self.check(
            "cors denies foreign origin",
            foreign.header("Access-Control-Allow-Origin") is None,
            "foreign origin was granted",
        )

    def check_authenticated_create_list_delete(self) -> None:
        name = f"{self.list_prefix}-{secrets.token_hex(6)}"
        created = self.request(
            "POST", "/api/lists", payload={"name": name}, authenticated=True
        )
        self.check("create list", created.status == 201, f"HTTP {created.status}")
        body = created.json()
        list_id = body.get("id") if isinstance(body, dict) else None
        version = body.get("version") if isinstance(body, dict) else None
        self.check(
            "created list shape",
            isinstance(list_id, str) and isinstance(version, int) and body.get("name") == name,
            "missing id/version or wrong name",
        )
        try:
            self.check("list contains created list", self.find_list(list_id), "not listed")
        finally:
            deleted = self.request(
                "DELETE",
                f"/api/lists/{urllib.parse.quote(list_id, safe='')}?expectedVersion={version}",
                authenticated=True,
            )
            self.check("delete list", deleted.status == 204, f"HTTP {deleted.status}")

    def find_list(self, list_id: str) -> bool:
        cursor: str | None = None
        for _ in range(MAX_LIST_PAGES):
            query = "?limit=100" + (f"&cursor={urllib.parse.quote(cursor, safe='')}" if cursor else "")
            page = self.request("GET", f"/api/lists{query}", authenticated=True)
            if page.status != 200:
                raise SmokeFailure(f"list lists: HTTP {page.status}")
            body = page.json()
            items = body.get("items") if isinstance(body, dict) else None
            if not isinstance(items, list):
                raise SmokeFailure("list lists: missing items")
            if any(isinstance(item, dict) and item.get("id") == list_id for item in items):
                return True
            cursor = body.get("nextCursor")
            if not cursor:
                return False
        return False

    def check_web(self) -> None:
        assert self.web_url is not None
        index = self.request("GET", "/", headers={"Accept": "text/html"}, base=self.web_url)
        self.check(
            "web index",
            index.status == 200 and "text/html" in (index.header("Content-Type") or ""),
            f"HTTP {index.status}",
        )
        config = self.request("GET", "/config.json", base=self.web_url)
        self.check("web runtime config", config.status == 200, f"HTTP {config.status}")
        body = config.json()
        self.check(
            "web config points at this API",
            isinstance(body, dict) and str(body.get("apiBaseUrl", "")).rstrip("/") == self.api_base_url,
            "apiBaseUrl differs from SMOKE_API_BASE_URL",
        )


def from_environment(environ: Mapping[str, str]) -> SmokeTest:
    def required(name: str) -> str:
        value = environ.get(name, "").strip()
        if not value:
            raise SmokeFailure(f"{name} is not set")
        return value

    require_auth = environ.get("SMOKE_REQUIRE_AUTH", "1").strip()
    if require_auth not in {"0", "1"}:
        raise SmokeFailure("SMOKE_REQUIRE_AUTH must be 0 or 1")
    web_url = environ.get("SMOKE_WEB_URL", "").strip()
    return SmokeTest(
        api_base_url=require_https("SMOKE_API_BASE_URL", required("SMOKE_API_BASE_URL")),
        web_origin=require_https("SMOKE_WEB_ORIGIN", required("SMOKE_WEB_ORIGIN")),
        access_token=environ.get("SMOKE_ACCESS_TOKEN", "").strip() or None,
        require_auth=require_auth == "1",
        web_url=require_https("SMOKE_WEB_URL", web_url) if web_url else None,
        list_prefix=environ.get("SMOKE_LIST_PREFIX", "smoke").strip() or "smoke",
    )


def main() -> int:
    try:
        smoke = from_environment(os.environ)
        smoke.run()
    except SmokeFailure as failure:
        print(f"FAIL {failure}", file=sys.stderr)
        return 1
    print(f"Smoke test passed ({len(smoke.passed)} checks).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
