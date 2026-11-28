"""Unit tests for scripts/smoke_test.py against an in-process fake of the deployed API."""

from __future__ import annotations

import io
import json
import unittest
import urllib.parse
from contextlib import redirect_stderr, redirect_stdout
from typing import Mapping

from scripts.smoke_test import Response, SmokeFailure, SmokeTest, from_environment

API = "https://abc.lambda-url.eu-central-1.on.aws"
WEB = "https://d111111abcdef8.cloudfront.net"
TOKEN = "eyJ.secret.token"


class FakeDeployment:
    """Implements the endpoints the smoke test uses, with switchable faults."""

    def __init__(self) -> None:
        self.lists: dict[str, dict] = {"other": {"id": "other", "name": "x", "type": "PERSONAL", "version": 1}}
        self.calls: list[tuple[str, str, dict]] = []
        self.auth_configured = True
        self.cors_wildcard = False
        self.hide_created = False
        self.page_size = 1

    def __call__(self, method: str, url: str, headers: Mapping[str, str], body: bytes | None) -> Response:
        self.calls.append((method, url, dict(headers)))
        parts = urllib.parse.urlsplit(url)
        query = urllib.parse.parse_qs(parts.query)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin == WEB:
            if parts.path == "/":
                return Response(200, {"Content-Type": "text/html; charset=utf-8"}, b"<html></html>")
            if parts.path == "/config.json":
                return Response(200, {"Content-Type": "application/json"}, json.dumps({"apiBaseUrl": API}).encode())
            return Response(404, {}, b"")
        if method == "OPTIONS":
            granted = "*" if self.cors_wildcard else (headers.get("Origin") if headers.get("Origin") == WEB else None)
            return Response(200, {"Access-Control-Allow-Origin": granted} if granted else {}, b"")
        if parts.path == "/health":
            return Response(200, {}, b'{"status":"ok"}')
        if headers.get("Authorization") != f"Bearer {TOKEN}":
            if not self.auth_configured:
                return Response(503, {}, b'{"error":{"code":"authentication_unavailable"}}')
            return Response(401, {"WWW-Authenticate": "Bearer"}, b'{"error":{"code":"unauthorized"}}')
        if parts.path == "/api/lists" and method == "POST":
            name = json.loads(body or b"{}")["name"]
            created = {"id": f"id-{len(self.lists)}", "name": name, "type": "PERSONAL", "version": 1}
            self.lists[created["id"]] = created
            return Response(201, {}, json.dumps(created).encode())
        if parts.path == "/api/lists" and method == "GET":
            visible = [item for key, item in self.lists.items() if not (self.hide_created and key != "other")]
            start = int(query.get("cursor", ["0"])[0])
            page = visible[start : start + self.page_size]
            payload: dict = {"items": page}
            if start + self.page_size < len(visible):
                payload["nextCursor"] = str(start + self.page_size)
            return Response(200, {}, json.dumps(payload).encode())
        if parts.path.startswith("/api/lists/") and method == "DELETE":
            list_id = urllib.parse.unquote(parts.path.rsplit("/", 1)[1])
            if list_id in self.lists and query.get("expectedVersion") == [str(self.lists[list_id]["version"])]:
                del self.lists[list_id]
                return Response(204, {}, b"")
            return Response(409, {}, b"")
        return Response(404, {}, b"")


def smoke(fake: FakeDeployment, **overrides) -> SmokeTest:
    settings = {"api_base_url": API, "web_origin": WEB, "access_token": TOKEN, "web_url": WEB, "transport": fake}
    settings.update(overrides)
    return SmokeTest(**settings)


def run_quietly(test: SmokeTest) -> str:
    output = io.StringIO()
    with redirect_stdout(output), redirect_stderr(output):
        test.run()
    return output.getvalue()


class SmokeTestTests(unittest.TestCase):
    def test_passes_against_a_healthy_deployment_and_leaves_no_residue(self) -> None:
        fake = FakeDeployment()
        test = smoke(fake)
        output = run_quietly(test)
        self.assertIn("delete list", test.passed)
        self.assertIn("web config points at this API", test.passed)
        self.assertEqual(list(fake.lists), ["other"])
        self.assertNotIn(TOKEN, output)

    def test_follows_pagination_to_find_the_created_list(self) -> None:
        fake = FakeDeployment()
        fake.page_size = 1
        test = smoke(fake)
        run_quietly(test)
        cursors = [url for method, url, _ in fake.calls if method == "GET" and "cursor=" in url]
        self.assertTrue(cursors)

    def test_fails_when_the_verifier_is_not_wired(self) -> None:
        fake = FakeDeployment()
        fake.auth_configured = False
        with self.assertRaisesRegex(SmokeFailure, "expected 401, got HTTP 503"):
            run_quietly(smoke(fake))

    def test_fails_on_a_wildcard_cors_grant(self) -> None:
        fake = FakeDeployment()
        fake.cors_wildcard = True
        with self.assertRaisesRegex(SmokeFailure, "cors preflight"):
            run_quietly(smoke(fake))

    def test_fails_and_still_cleans_up_when_the_list_is_missing(self) -> None:
        fake = FakeDeployment()
        fake.hide_created = True
        with self.assertRaisesRegex(SmokeFailure, "list contains created list"):
            run_quietly(smoke(fake))
        self.assertEqual(list(fake.lists), ["other"])

    def test_requires_a_token_unless_explicitly_skipped(self) -> None:
        with self.assertRaisesRegex(SmokeFailure, "SMOKE_ACCESS_TOKEN is required"):
            run_quietly(smoke(FakeDeployment(), access_token=None))
        test = smoke(FakeDeployment(), access_token=None, require_auth=False)
        run_quietly(test)
        self.assertNotIn("create list", test.passed)

    def test_the_token_is_sent_only_to_the_api(self) -> None:
        fake = FakeDeployment()
        run_quietly(smoke(fake))
        for _, url, headers in fake.calls:
            if url.startswith(WEB):
                self.assertNotIn("Authorization", headers)

    def test_environment_is_validated(self) -> None:
        base = {"SMOKE_API_BASE_URL": f"{API}/", "SMOKE_WEB_ORIGIN": WEB}
        test = from_environment(base)
        self.assertEqual(test.api_base_url, API)
        self.assertTrue(test.require_auth)
        for broken in (
            {"SMOKE_WEB_ORIGIN": WEB},
            {**base, "SMOKE_API_BASE_URL": "http://api.example.test"},
            {**base, "SMOKE_API_BASE_URL": f"{API}?token=x"},
            {**base, "SMOKE_REQUIRE_AUTH": "maybe"},
        ):
            with self.assertRaises(SmokeFailure):
                from_environment(broken)


if __name__ == "__main__":
    unittest.main()
