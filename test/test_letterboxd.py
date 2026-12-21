import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
import letterboxd
from playwright.sync_api import TimeoutError as BrowserTimeout


class SweepTests(unittest.TestCase):
    def run_jobs(self, responses, count=1):
        jobs = [[str(i), f"https://letterboxd.com/tmdb/{i}/"] for i in range(count)]
        output = io.StringIO()
        with (
            patch.object(letterboxd, "Camoucat"),
            patch.object(letterboxd, "read_film", side_effect=responses) as read,
            patch("sys.stdin", io.StringIO(json.dumps(jobs))),
            patch("sys.__stdout__", output),
            patch("time.sleep") as sleep,
        ):
            letterboxd.sweep()
        delays = [call.args[0] for call in sleep.call_args_list if call.args[0] != 1]
        return read.call_count, delays, [json.loads(line) for line in output.getvalue().splitlines()]

    def test_recovers_on_last_attempt(self):
        film = {"ld": "metadata"}
        calls, delays, results = self.run_jobs([BrowserTimeout("slow")] * 3 + [film])
        self.assertEqual((calls, delays), (4, [5, 15, 45]))
        self.assertEqual(results, [["0", {"film": film}]])

    def test_exhausted_retries_count_as_one_failed_film(self):
        calls, delays, results = self.run_jobs([BrowserTimeout("slow")] * 4 + [None], 2)
        self.assertEqual((calls, delays), (5, [5, 15, 45]))
        self.assertEqual(results, [["0", {"error": "slow"}], ["1", {"film": None}]])

    def test_block_stops_even_during_retry(self):
        for code in (403, 429):
            calls, delays, _ = self.run_jobs([BrowserTimeout("slow"), ValueError(f"Letterboxd {code}")], 2)
            self.assertEqual((calls, delays), (2, [5]))

    def test_missing_film_does_not_retry(self):
        calls, delays, _ = self.run_jobs([None])
        self.assertEqual((calls, delays), (1, []))
