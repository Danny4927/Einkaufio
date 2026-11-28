#!/usr/bin/env python3
"""Package a Lambda custom-runtime executable as a deterministic `bootstrap.zip` (ADR 021).

The archive holds exactly one entry, `bootstrap`, with mode 0755 and a fixed timestamp, so
the same binary always yields byte-identical archives and the same Terraform
`source_code_hash`. A SHA-256 manifest is written next to the zip for artifact promotion.

Usage: package_lambda.py <executable> <output.zip>
"""

from __future__ import annotations

import hashlib
import stat
import sys
import zipfile
from pathlib import Path

FIXED_TIMESTAMP = (1980, 1, 1, 0, 0, 0)
ENTRY_NAME = "bootstrap"
ELF_MAGIC = b"\x7fELF"


def package(executable: Path, output: Path) -> str:
    """Write the zip and its `.sha256` manifest; return the zip's SHA-256 hex digest."""
    data = executable.read_bytes()
    if not data.startswith(ELF_MAGIC):
        raise ValueError(f"{executable} is not an ELF executable")
    output.parent.mkdir(parents=True, exist_ok=True)
    info = zipfile.ZipInfo(ENTRY_NAME, date_time=FIXED_TIMESTAMP)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3  # Unix, so that the permission bits below are honoured.
    info.external_attr = (stat.S_IFREG | 0o755) << 16
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr(info, data, compresslevel=9)
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    Path(f"{output}.sha256").write_text(f"{digest}  {output.name}\n", encoding="utf-8")
    return digest


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        digest = package(Path(argv[1]), Path(argv[2]))
    except (OSError, ValueError) as error:
        print(f"package_lambda: {error}", file=sys.stderr)
        return 1
    print(f"{argv[2]} sha256={digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
