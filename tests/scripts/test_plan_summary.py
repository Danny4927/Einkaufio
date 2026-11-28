"""Unit tests for scripts/plan_summary.py."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from scripts.plan_summary import change_set, compare, summarize

PLAN = {
    "resource_changes": [
        {"address": "module.app.module.api.aws_lambda_function.this", "change": {"actions": ["update"], "after": {"description": "x"}}},
        {"address": "module.app.module.table.aws_dynamodb_table.this", "change": {"actions": ["no-op"]}},
        {"address": "module.app.module.monitoring.aws_sns_topic_subscription.email[\"0\"]", "change": {"actions": ["create"], "after": {"endpoint": "ops@example.com"}}},
        {"address": "module.app.module.web.aws_s3_bucket.site", "change": {"actions": ["delete", "create"]}},
    ],
    "resource_drift": [
        {"address": "module.app.module.api.aws_lambda_function.this", "change": {"actions": ["update"]}},
    ],
}


class PlanSummaryTests(unittest.TestCase):
    def test_change_set_omits_no_ops_and_is_sorted(self) -> None:
        addresses = [item["address"] for item in change_set(PLAN)]
        self.assertEqual(addresses, sorted(addresses))
        self.assertNotIn("module.app.module.table.aws_dynamodb_table.this", addresses)

    def test_summary_lists_actions_and_drift_without_attribute_values(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            plan = Path(directory, "plan.json")
            plan.write_text(json.dumps(PLAN))
            summary = Path(directory, "summary.md")
            changes = Path(directory, "changes.json")
            summarize(plan, summary, changes, "dev plan")
            text = summary.read_text()
            self.assertIn("1 to create, 1 to replace, 1 to update", text)
            self.assertIn("| replace | `module.app.module.web.aws_s3_bucket.site` |", text)
            self.assertIn("Drift detected", text)
            self.assertNotIn('"x"', text)
            self.assertEqual(len(json.loads(changes.read_text())), 3)

    def test_empty_plan(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            plan = Path(directory, "plan.json")
            plan.write_text(json.dumps({"resource_changes": []}))
            summary = Path(directory, "summary.md")
            summarize(plan, summary, Path(directory, "changes.json"), "prod plan")
            self.assertIn("No changes", summary.read_text())

    def test_compare_detects_added_removed_and_changed_actions(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            reviewed = Path(directory, "reviewed.json")
            fresh = Path(directory, "fresh.json")
            reviewed.write_text(json.dumps([{"address": "a", "actions": ["update"]}, {"address": "b", "actions": ["create"]}]))
            fresh.write_text(json.dumps([{"address": "a", "actions": ["delete", "create"]}, {"address": "c", "actions": ["create"]}]))
            self.assertEqual(len(compare(reviewed, fresh)), 3)
            self.assertEqual(compare(reviewed, reviewed), [])


if __name__ == "__main__":
    unittest.main()
