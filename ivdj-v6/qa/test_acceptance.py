# SPDX-License-Identifier: MIT
import copy
import unittest

from acceptance import MATRIX, TASKS, percentile, validate_screenreader

COMMIT = "a" * 40


def example():
    return {
        "commit": COMMIT,
        "sessions": [{
            "screenreader": sr, "browser": browser, "screenreader_version": "fixture",
            "browser_version": "fixture", "os_version": "fixture", "reviewer": "fixture",
            "tested_at": "fixture", "evidence": "fixture", "findings": [],
            "tasks": {key: {"status": "pass", "observed": "fixture"} for key in TASKS},
        } for sr, browser in sorted(MATRIX)],
    }


class TestAcceptance(unittest.TestCase):
    def test_percentiles(self):
        self.assertEqual(percentile(range(1, 101), .95), 95)
        self.assertEqual(percentile(range(1, 101), .99), 99)
        with self.assertRaises(ValueError):
            percentile([], .99)

    def test_schema_valid_fixture(self):
        # This verifies only format acceptance, not actual manual testing.
        validate_screenreader(example(), COMMIT)

    def test_reject_missing_wrong_or_obsolete_sessions(self):
        data = example()
        failures = [({}, COMMIT), (data, "b" * 40)]
        no_task = copy.deepcopy(data)
        no_task["sessions"][0]["tasks"].pop("stems")
        failures.append((no_task, COMMIT))
        same_combo = copy.deepcopy(data)
        same_combo["sessions"][1] = same_combo["sessions"][0]
        failures.append((same_combo, COMMIT))
        for i, (invalid, commit) in enumerate(failures):
            with self.subTest(i=i), self.assertRaises(ValueError):
                validate_screenreader(invalid, commit)

    def test_unresolved_blocker(self):
        data = example()
        data["sessions"][1]["findings"] = [{"severity": "blocker"}]
        with self.assertRaises(ValueError):
            validate_screenreader(data, COMMIT)

    def test_failed_task(self):
        data = example()
        data["sessions"][1]["tasks"]["navigation"]["status"] = "fail"
        with self.assertRaises(ValueError):
            validate_screenreader(data, COMMIT)


if __name__ == "__main__":
    unittest.main()
