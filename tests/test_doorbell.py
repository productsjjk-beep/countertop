"""Doorbell overlays accept only configured events and proxy only active snapshots."""

import importlib.util
import os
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
from server import doorbell  # noqa: E402


CAMERA = {"id": "front", "name": "Front door", "haSource": "ha1", "entity": "camera.front_door",
          "eventKey": "event-key", "duration": "30", "cooldown": "20", "interruptCooking": True, "night": False}
HA = {"id": "ha1", "url": "http://home.example:8123", "token": "ha-token"}


class DoorbellEvents(unittest.TestCase):
    def setUp(self):
        self.token_file = Path(TMP.name) / "camera-event-token"
        self.token_file.write_text("event-token\n")
        self.old_token_file = os.environ.get("COUNTERTOP_CAMERA_EVENT_TOKEN_FILE")
        os.environ["COUNTERTOP_CAMERA_EVENT_TOKEN_FILE"] = str(self.token_file)
        self.real_sources = doorbell.sources_load
        self.real_fetch = doorbell._camera_image_fetch
        doorbell.sources_load = lambda: {"doorbells": [CAMERA], "homeassistant": [HA]}
        doorbell.ACTIVE = None
        doorbell.LAST_EVENT.clear()
        doorbell.SEEN_EVENTS.clear()

    def tearDown(self):
        doorbell.sources_load = self.real_sources
        doorbell._camera_image_fetch = self.real_fetch
        doorbell.ACTIVE = None
        doorbell.LAST_EVENT.clear()
        doorbell.SEEN_EVENTS.clear()
        if self.old_token_file is None:
            os.environ.pop("COUNTERTOP_CAMERA_EVENT_TOKEN_FILE", None)
        else:
            os.environ["COUNTERTOP_CAMERA_EVENT_TOKEN_FILE"] = self.old_token_file

    def test_event_requires_bearer_token_and_configured_key(self):
        self.assertEqual(doorbell.camera_event({}, {"key": "event-key"}, 100)[0], 401)
        self.assertEqual(doorbell.camera_event({"Authorization": "Bearer event-token"}, {"key": "wrong"}, 100)[0], 403)
        self.assertEqual(doorbell.camera_event({"Authorization": "Bearer event-token"}, {"key": "event-key", "extra": "no"}, 100)[0], 400)

    def test_event_is_transient_redacted_and_repeated_event_extends_it(self):
        headers = {"Authorization": "Bearer event-token"}
        code, result = doorbell.camera_event(headers, {"key": "event-key", "event_id": "ring-1"}, 100)
        self.assertEqual(code, 202)
        self.assertTrue(result["accepted"])
        self.assertEqual(result["active"]["expiresAt"], 130000)
        _code, duplicate = doorbell.camera_event(headers, {"key": "event-key", "event_id": "ring-1"}, 105)
        self.assertFalse(duplicate["accepted"])
        self.assertEqual(duplicate["active"]["expiresAt"], 130000)
        self.assertNotIn("entity", result["active"])
        self.assertNotIn("haSource", result["active"])
        code, result = doorbell.camera_event(headers, {"key": "event-key", "event_id": "ring-2"}, 105)
        self.assertEqual(code, 202)
        self.assertTrue(result["accepted"])
        self.assertNotIn("eventId", result["active"])
        self.assertEqual(result["active"]["expiresAt"], 135000)
        self.assertIsNone(doorbell.camera_active(136)["active"])

    def test_active_lists_only_manual_camera_choices(self):
        active = doorbell.camera_active(100)
        self.assertEqual(active["available"], [{"id": "front", "name": "Front door"}])
        self.assertNotIn("entity", active["available"][0])
        code, result = doorbell.camera_open("front", now=100)
        self.assertEqual(code, 202)
        self.assertFalse(result["active"]["automatic"])

    def test_image_is_only_available_for_the_active_allowlisted_camera(self):
        seen = []
        doorbell._camera_image_fetch = lambda src, entity: (seen.append((src, entity)) or (b"jpeg", "image/jpeg"))
        self.assertEqual(doorbell.camera_image("front", 100)[0], 404)
        doorbell.camera_open("front", now=100)
        code, image, content_type = doorbell.camera_image("front", 101)
        self.assertEqual((code, image, content_type), (200, b"jpeg", "image/jpeg"))
        self.assertEqual(seen, [(HA, "camera.front_door")])
        self.assertEqual(doorbell.camera_image("unknown", 101)[0], 404)

    def test_origin_rejects_paths_credentials_and_redirectable_sources(self):
        self.assertEqual(doorbell._ha_origin(HA), "http://home.example:8123")
        self.assertEqual(doorbell._ha_origin({"url": "http://a.example/not-home-assistant"}), "")
        self.assertEqual(doorbell._ha_origin({"url": "http://token@a.example"}), "")


if __name__ == "__main__":
    unittest.main()
