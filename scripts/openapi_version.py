#!/usr/bin/env python3
"""Print the major version of an OpenAPI document's `info.version` (semver `MAJOR.MINOR.PATCH`).

Used by scripts/openapi_breaking.sh: breaking changes are accepted only together with a
major version bump, the explicit and reviewable declaration of an incompatible release.
Standard library only, so the YAML is scanned for the `info:` block instead of parsed.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

INFO_VERSION = re.compile(
    r"^info:[ \t]*\n(?:[ \t]+.*\n|[ \t]*\n)*?[ \t]+version:[ \t]*['\"]?(\d+)\.(\d+)\.(\d+)['\"]?[ \t]*$",
    re.MULTILINE,
)


def major_version(text: str) -> int:
    match = INFO_VERSION.search(text)
    if match is None:
        raise ValueError("info.version must be a MAJOR.MINOR.PATCH version")
    return int(match.group(1))


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        print(major_version(Path(argv[1]).read_text(encoding="utf-8")))
    except (OSError, ValueError) as error:
        print(f"openapi_version: {argv[1]}: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
