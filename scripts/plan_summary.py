#!/usr/bin/env python3
"""Summarise a Terraform JSON plan without attribute values (roadmap A3, ADR 022).

Reads `terraform show -json <planfile>` from a file and writes

- a Markdown summary (counts plus one row per changed resource address and action), and
- a normalized change set (JSON list of {address, actions}, sorted), used to prove that the
  fresh plan of an approved production deployment equals the reviewed plan.

Attribute values are never emitted: plans can contain personal data (alert e-mail
addresses) and the summary is published as a workflow artifact.

Usage:
  plan_summary.py summarize <plan.json> <summary.md> <changes.json> <title>
  plan_summary.py compare <reviewed-changes.json> <fresh-changes.json>
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

ACTION_LABELS = {
    ("create",): "create",
    ("update",): "update",
    ("delete",): "delete",
    ("delete", "create"): "replace",
    ("create", "delete"): "replace",
    ("read",): "read",
}


def change_set(plan: dict[str, Any]) -> list[dict[str, Any]]:
    """Every resource change except no-ops, as sorted {address, actions} records."""
    changes = []
    for change in plan.get("resource_changes", []):
        actions = list(change.get("change", {}).get("actions", []))
        if actions in (["no-op"], []):
            continue
        changes.append({"address": change["address"], "actions": actions})
    return sorted(changes, key=lambda item: item["address"])


def label(actions: list[str]) -> str:
    return ACTION_LABELS.get(tuple(actions), "+".join(actions))


def summary_markdown(title: str, changes: list[dict[str, Any]], plan: dict[str, Any]) -> str:
    counts: dict[str, int] = {}
    for change in changes:
        counts[label(change["actions"])] = counts.get(label(change["actions"]), 0) + 1
    lines = [f"## {title}", ""]
    if not changes:
        lines.append("No changes. Infrastructure matches the configuration.")
    else:
        rendered = ", ".join(f"{count} to {name}" for name, count in sorted(counts.items()))
        lines += [f"**Plan:** {rendered}.", "", "| Action | Resource |", "| --- | --- |"]
        lines += [f"| {label(change['actions'])} | `{change['address']}` |" for change in changes]
    drift = [item for item in plan.get("resource_drift", []) if item.get("change", {}).get("actions") != ["no-op"]]
    if drift:
        lines += ["", f"**Drift detected outside Terraform:** {len(drift)} resource(s)."]
        lines += [f"- `{item['address']}`" for item in sorted(drift, key=lambda item: item["address"])]
    lines += ["", "_Attribute values are omitted on purpose (ADR 022)._", ""]
    return "\n".join(lines)


def summarize(plan_path: Path, summary_path: Path, changes_path: Path, title: str) -> list[dict[str, Any]]:
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    changes = change_set(plan)
    summary_path.write_text(summary_markdown(title, changes, plan), encoding="utf-8")
    changes_path.write_text(json.dumps(changes, indent=2) + "\n", encoding="utf-8")
    return changes


def compare(reviewed_path: Path, fresh_path: Path) -> list[str]:
    """Differences between the reviewed and the fresh change set (empty when identical)."""
    reviewed = {item["address"]: item["actions"] for item in json.loads(reviewed_path.read_text(encoding="utf-8"))}
    fresh = {item["address"]: item["actions"] for item in json.loads(fresh_path.read_text(encoding="utf-8"))}
    differences = []
    for address in sorted(reviewed.keys() | fresh.keys()):
        if reviewed.get(address) != fresh.get(address):
            differences.append(f"{address}: reviewed {reviewed.get(address)} != fresh {fresh.get(address)}")
    return differences


def main(argv: list[str]) -> int:
    if len(argv) == 6 and argv[1] == "summarize":
        changes = summarize(Path(argv[2]), Path(argv[3]), Path(argv[4]), argv[5])
        print(f"{len(changes)} resource change(s)")
        return 0
    if len(argv) == 4 and argv[1] == "compare":
        differences = compare(Path(argv[2]), Path(argv[3]))
        if differences:
            print("Fresh plan differs from the reviewed plan:", file=sys.stderr)
            for difference in differences:
                print(f"- {difference}", file=sys.stderr)
            return 1
        print("Fresh plan matches the reviewed plan.")
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
