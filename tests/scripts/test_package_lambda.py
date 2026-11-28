"""Unit tests for scripts/package_lambda.py."""

from __future__ import annotations

import hashlib
import stat
import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts.package_lambda import package

FAKE_ELF = b"\x7fELF" + b"\x00" * 64


class PackageLambdaTests(unittest.TestCase):
    def test_writes_a_single_executable_bootstrap_entry_and_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            executable = Path(directory, "einkaufio-api")
            executable.write_bytes(FAKE_ELF)
            output = Path(directory, "out", "bootstrap.zip")
            digest = package(executable, output)
            with zipfile.ZipFile(output) as archive:
                (info,) = archive.infolist()
                self.assertEqual(info.filename, "bootstrap")
                self.assertEqual(stat.S_IMODE(info.external_attr >> 16), 0o755)
                self.assertEqual(archive.read("bootstrap"), FAKE_ELF)
            self.assertEqual(digest, hashlib.sha256(output.read_bytes()).hexdigest())
            self.assertEqual(Path(f"{output}.sha256").read_text(), f"{digest}  bootstrap.zip\n")

    def test_identical_input_yields_identical_archives(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            executable = Path(directory, "einkaufio-api")
            executable.write_bytes(FAKE_ELF)
            first = package(executable, Path(directory, "a.zip"))
            second = package(executable, Path(directory, "b.zip"))
            self.assertEqual(first, second)

    def test_rejects_non_elf_input(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            script = Path(directory, "bootstrap.sh")
            script.write_text("#!/bin/sh\n")
            with self.assertRaises(ValueError):
                package(script, Path(directory, "bootstrap.zip"))


if __name__ == "__main__":
    unittest.main()
