"""Unit tests for scripts/openapi_version.py."""

from __future__ import annotations

import unittest

from scripts.openapi_version import major_version


class OpenApiVersionTests(unittest.TestCase):
    def test_reads_the_info_version_major(self) -> None:
        document = "openapi: 3.1.0\ninfo:\n  title: Einkaufio API\n  version: 2.1.3\n  description: |\n    x\npaths: {}\n"
        self.assertEqual(major_version(document), 2)

    def test_accepts_quoted_versions_and_ignores_other_version_keys(self) -> None:
        document = "openapi: 3.1.0\ninfo:\n  title: t\n  version: '10.0.0'\ncomponents:\n  schemas:\n    X:\n      version: 99.0.0\n"
        self.assertEqual(major_version(document), 10)

    def test_rejects_non_semver_versions(self) -> None:
        for document in ("info:\n  version: latest\n", "info:\n  title: t\n", "openapi: 3.1.0\n"):
            with self.assertRaises(ValueError):
                major_version(document)


if __name__ == "__main__":
    unittest.main()
