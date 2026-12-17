import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from jobs import raiffeisen_hypo as job  # noqa: E402

PRODUCTS = [
    {"type": "VARIABLE", "variants": [{"durationInMonths": 0, "rate": 3.0}]},
    {"type": "FIXED", "variants": [
        {"durationInMonths": 12, "rate": 1.75}, {"durationInMonths": 60, "rate": 1.73},
        {"durationInMonths": 120, "rate": 1.94}, {"durationInMonths": 180, "rate": None}]},
]


class FakeDb:
    def __init__(self, securities):
        self.securities, self.prices = securities, []

    def securities_for_collector(self, cid):
        assert cid == 175
        return self.securities

    def upsert_price(self, *row):
        self.prices.append(row)


class RaiffeisenHypoTest(unittest.TestCase):
    def test_parse_rates_takes_fixed_only(self):
        self.assertEqual(job.parse_rates(PRODUCTS), {12: 1.75, 60: 1.73, 120: 1.94})

    def test_parse_rates_without_fixed_fails(self):
        with self.assertRaises(RuntimeError):
            job.parse_rates([{"type": "VARIABLE", "variants": []}])

    def test_run_writes_known_and_reports_missing(self):
        db = FakeDb([
            {"SecurityID": 31009, "SecurityName": "Raiffeisen Winterthur Hypothek 1 Jahr Zinssatz"},
            {"SecurityID": 31012, "SecurityName": "Raiffeisen Winterthur Hypothek 15 Jahr Zinssatz"},
            {"SecurityID": 1, "SecurityName": "Unbekannt"},
        ])
        with mock.patch.object(job, "http_json", return_value=PRODUCTS):
            added, errors = job.run(db)
        self.assertEqual(added, 1)
        self.assertEqual(db.prices[0][0:2], (31009, 1.75))
        self.assertEqual(db.prices[0][3], job.SOURCE)
        self.assertEqual(len(errors), 2)

    def test_run_api_error_returns_error(self):
        with mock.patch.object(job, "http_json", side_effect=RuntimeError("HTTP 400")):
            added, errors = job.run(FakeDb([]))
        self.assertEqual((added, len(errors)), (0, 1))


if __name__ == "__main__":
    unittest.main()
