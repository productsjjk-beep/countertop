import os
import sys
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

from server import access, context
from server import sources
from server.feeds import kolbhub


class AccessTests(unittest.TestCase):
    def setUp(self):
        self.gate = access.Access({access.ADMIN: b"a" * 32, access.DISPLAY: b"d" * 32}, secure=True)

    def test_separate_expiring_roles(self):
        with patch.object(access.time, "time", return_value=100):
            payload = "display.200"
            signed = payload + "." + self.gate._signature(payload, access.DISPLAY)
            cookie = self.gate._cookie(signed, 100)
            self.assertIn("Secure", cookie)
            self.assertIn("HttpOnly", cookie)
            self.assertEqual(self.gate.session(cookie.split(";")[0]), access.DISPLAY)
            self.assertIsNone(self.gate.session(cookie.split(";")[0].replace("display.", "admin.")))
        with patch.object(access.time, "time", return_value=201):
            self.assertIsNone(self.gate.session(cookie.split(";")[0]))

    def test_display_route_and_origin_rules(self):
        self.assertTrue(self.gate.can_display("GET", "/ipad", {}))
        self.assertTrue(self.gate.can_display("GET", "/events", {"month": ["1"]}))
        self.assertFalse(self.gate.can_display("GET", "/events", {"url": ["https://invalid.example"]}))
        self.assertFalse(self.gate.can_display("GET", "/sources", {}))
        self.assertFalse(self.gate.can_display("GET", "/diagnostics", {}))
        self.assertFalse(self.gate.can_display("POST", "/config", {}))
        self.assertFalse(self.gate.same_origin({"Origin": "https://somewhere.example", "Host": "dashboard.example"}))
        self.assertTrue(self.gate.same_origin({"Origin": "https://dashboard.example", "Host": "dashboard.example"}))

    def test_pins_need_a_separate_signing_key(self):
        codes = {access.ADMIN: b"01234567", access.DISPLAY: b"012345"}
        with self.assertRaisesRegex(RuntimeError, "separate session key"):
            access.Access(codes)
        payload = "display.200"
        first = access.Access(codes, session_key=b"a" * 32)
        second = access.Access(codes, session_key=b"b" * 32)
        self.assertNotEqual(first._signature(payload, access.DISPLAY), second._signature(payload, access.DISPLAY))
        self.assertEqual(first.pins[access.DISPLAY], 6)
        self.assertEqual(first.pins[access.ADMIN], 8)

    def test_attempt_limits_are_separate_by_role_and_expire(self):
        with patch.object(access.time, "monotonic", return_value=100):
            for _ in range(access.CLIENT_ATTEMPTS):
                self.assertEqual(self.gate._check_code("client", access.DISPLAY, b"incorrect"), 401)
            self.assertEqual(self.gate._check_code("client", access.DISPLAY, b"d" * 32), 429)
            self.assertEqual(self.gate._check_code("client", access.ADMIN, b"a" * 32), 303)
            for n in range(access.ROLE_ATTEMPTS - access.CLIENT_ATTEMPTS):
                self.assertEqual(self.gate._check_code(str(n), access.DISPLAY, b"incorrect"), 401)
            self.assertEqual(self.gate._check_code("another-client", access.DISPLAY, b"d" * 32), 429)
        with patch.object(access.time, "monotonic", return_value=100 + access.ATTEMPT_WINDOW):
            self.assertEqual(self.gate._check_code("client", access.DISPLAY, b"d" * 32), 303)

    def test_embed_only_uses_the_configured_https_origin(self):
        with patch.dict(os.environ, {"COUNTERTOP_TRUSTED_HA_EMBED_ORIGINS": "https://home.example"}):
            self.assertEqual(sources.trusted_ha_embed("https://home.example/kiosk"), "https://home.example/kiosk")
            for url in ("http://home.example/kiosk", "https://home.example.evil.invalid/kiosk", "https://key@home.example/", "https://home.example/?token=abc"):
                self.assertEqual(sources.trusted_ha_embed(url), "")


class ContextTests(unittest.TestCase):
    def setUp(self):
        self.morning = dict(id="a", name="Morning", trigger=context.SCHEDULE, page="morning", start="06:00", until="08:00")
        self.night = dict(id="b", name="Night", trigger=context.SCHEDULE, page="night", start="22:00", until="06:00", days="Fri")
        self.sports = dict(id="c", name="Game", trigger=context.SPORT, page="sports", priority="1")

    def test_weeknight_crosses_midnight_and_has_exclusive_end(self):
        self.assertTrue(context.scheduled(self.night, datetime(2026, 12, 12, 5, 59)))
        self.assertFalse(context.scheduled(self.night, datetime(2026, 12, 12, 6, 0)))
        self.assertFalse(context.scheduled(self.night, datetime(2026, 12, 13, 3, 0)))

    def test_active_sports_wins_and_recovers_to_scheduled_mode(self):
        rules = [self.morning, self.night, self.sports]
        now = datetime(2026, 12, 12, 6, 0)
        one = context.evaluate(rules, {"morning", "night", "sports"}, now, lambda *_: True, lambda _: False)
        self.assertEqual(one["effective"]["id"], "c")
        self.assertEqual(one["scheduled"]["id"], "a")
        two = context.evaluate(rules, {"morning", "night", "sports"}, now, lambda *_: False, lambda _: False)
        self.assertEqual(two["effective"]["id"], "a")


class MealsFeedTests(unittest.TestCase):
    def setUp(self):
        kolbhub._CACHE.clear()
        self.source = {"id": "test", "baseUrl": "https://meals.example", "key": "example"}

    def tearDown(self):
        kolbhub._CACHE.clear()

    def test_empty_is_success_and_expired_stale_data_is_cleared(self):
        with patch.object(kolbhub, "get_source", return_value=self.source), \
                patch.object(kolbhub, "_request", side_effect=[{"start": "2026-12-07", "days": []}, OSError(), OSError()]), \
                patch.object(kolbhub.time, "monotonic", side_effect=[100, 100, 161, 161, 7400, 7400]):
            initial = kolbhub.meal_plan("test", "2026-12-07")
            self.assertEqual(initial["days"], [])
            self.assertIsNone(initial["error"])
            stale = kolbhub.meal_plan("test", "2026-12-07")
            self.assertTrue(stale["stale"])
            self.assertEqual(stale["days"], [])
            expired = kolbhub.meal_plan("test", "2026-12-07")
            self.assertNotIn("days", expired)
            self.assertTrue(expired["error"])

    def test_allowlist_is_exact_and_rejects_credentials(self):
        with patch.dict(os.environ, {"COUNTERTOP_TRUSTED_MEALS_ORIGINS": "https://meals.example"}):
            self.assertEqual(kolbhub.trusted_origin("https://meals.example/"), "https://meals.example")
            for url in ("https://other.example", "https://hi@meals.example", "https://meals.example/other", "http://meals.example"):
                with self.subTest(url=url), self.assertRaises(ValueError):
                    kolbhub.trusted_origin(url)
