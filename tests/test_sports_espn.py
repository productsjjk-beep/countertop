"""ESPN team schedules keep stable team IDs, live scores and legacy soccer support.

Run with: python3 tests/test_sports_espn.py
"""

import importlib.util
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parent.parent
TMP = TemporaryDirectory()
os.environ["COUNTERTOP_DATA"] = TMP.name
spec = importlib.util.spec_from_file_location("countertop", ROOT / "tools" / "countertop.py")
ct = importlib.util.module_from_spec(spec)
sys.argv = ["countertop.py"]
spec.loader.exec_module(ct)
sports = sys.modules["server.feeds.sports"]


def at(hours):
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def event(event_id, when, ours, theirs, state="pre", completed=False, detail="Scheduled", scores=("0", "0")):
    return {"id": event_id, "date": when, "competitions": [{
        "venue": {"fullName": "LaVell Edwards Stadium"},
        "geoBroadcasts": [{"media": {"shortName": "ESPN"}}],
        "notes": [{"headline": "Big 12"}],
        "status": {"type": {"state": state, "completed": completed, "shortDetail": detail}},
        "competitors": [
            {"homeAway": "home", "team": {"id": "252", "displayName": "BYU Cougars", "shortDisplayName": "BYU", "logo": "https://a.espncdn.com/byu.png"},
             "score": scores[0], "winner": ours},
            {"homeAway": "away", "team": {"id": "99", "displayName": "Utah Utes", "shortDisplayName": "Utah", "logo": "https://a.espncdn.com/utah.png"},
             "score": scores[1], "winner": theirs},
        ],
    }]}


TEAMS = {"sports": [{"leagues": [{"teams": [{"team": {
    "id": "252", "displayName": "BYU Cougars", "shortDisplayName": "BYU", "abbreviation": "BYU",
    "logo": "https://a.espncdn.com/byu.png", "color": "003DA5", "alternateColor": "FFFFFF",
}}]}]}]}


class EspnSports(unittest.TestCase):
    def setUp(self):
        sports.TEAM_CACHES.clear()
        sports.TEAM_COLOR_CACHE.clear()
        self.real_get_json = sports._get_json
        self.real_sources_load = sports.sources_load
        self.calls = []
        self.failing = False
        sports._get_json = self.fake
        sports.sources_load = lambda: {"teams": [{"id": "byu", "name": "BYU Cougars",
                                                     "league": "football/college-football", "teamId": "252"}]}

    def tearDown(self):
        sports._get_json = self.real_get_json
        sports.sources_load = self.real_sources_load

    def fake(self, url, data=None, timeout=15):
        self.calls.append(url)
        if self.failing:
            raise OSError("provider offline")
        if url.endswith("/teams"):
            return TEAMS
        if "scoreboard" in url:
            # ESPN's scoreboard has the current live event. It must replace the older schedule copy.
            return {"events": [event("live", at(1), None, None, "in", False, "Q3 08:12", ("21", "14"))]}
        if "teams/252/schedule" in url:
            return {"events": [
                event("final", at(-48), True, False, "post", True, "Final", ("31", "17")),
                event("live", at(1), None, None),
                event("future", at(72), None, None, "pre", False, "Sat, 5:00 PM", ("0", "0")),
                event("canceled", at(96), None, None, "pre", False, "Canceled", ("0", "0")),
            ]}
        raise AssertionError("unexpected URL " + url)

    def test_directory_uses_the_sport_path_and_returns_stable_selection_data(self):
        rows = sports.team_directory("football/college-football", "byu")
        self.assertEqual(rows, [{"id": "252", "name": "BYU Cougars", "shortName": "BYU", "abbreviation": "BYU",
                                 "logo": "https://a.espncdn.com/byu.png", "colors": ["#003da5", "#ffffff"]}])
        self.assertIn("/sports/football/college-football/teams", self.calls[0])

    def test_merges_schedule_with_live_scoreboard_and_does_not_invent_scheduled_scores(self):
        data = sports.team_matches("byu")
        self.assertEqual(data["teamId"], "252")
        self.assertEqual(data["last"]["id"], "final")
        self.assertEqual(data["last"]["us"], 31)
        self.assertEqual(data["next"]["id"], "live")
        self.assertTrue(data["next"]["live"])
        self.assertEqual(data["next"]["us"], 21)
        self.assertEqual(data["next"]["clock"], "Q3 08:12")
        self.assertEqual(data["next"]["venue"], "LaVell Edwards Stadium")
        self.assertEqual(data["next"]["broadcast"], "ESPN")
        self.assertEqual(data["next"]["logo"], "https://a.espncdn.com/byu.png")
        self.assertEqual(data["next"]["oppLogo"], "https://a.espncdn.com/utah.png")
        scheduled = next(game for game in data["upcoming"] if game["id"] == "future")
        self.assertIsNone(scheduled["us"])
        self.assertIsNone(scheduled["them"])
        self.assertNotIn("canceled", [game["id"] for game in data["upcoming"]])
        self.assertTrue(any("teams/252/schedule" in url for url in self.calls))

    def test_uses_last_valid_games_with_a_bounded_retry_after_an_outage(self):
        first = sports.team_matches("byu")
        self.assertFalse(first["stale"])
        entry = next(iter(sports.TEAM_CACHES.values()))
        entry["at"] = 0
        self.failing = True
        stale = sports.team_matches("byu")
        self.assertTrue(stale["stale"])
        self.assertEqual(stale["next"]["id"], "live")
        self.assertIn("retryAfter", stale["provider"])
        calls = len(self.calls)
        self.assertTrue(sports.team_matches("byu")["stale"])
        self.assertEqual(len(self.calls), calls, "backoff avoids repeat requests while the provider is down")

    def test_legacy_soccer_path_and_name_only_selection_stay_valid(self):
        self.assertEqual(sports._espn_league_path("usa.1"), "soccer/usa.1")
        self.assertEqual(sports._espn_league_path("basketball/nba"), "basketball/nba")
        self.assertEqual(sports.team_colors("football/college-football", "BYU Cougars"), ["#003da5", "#ffffff"])


if __name__ == "__main__":
    unittest.main()
