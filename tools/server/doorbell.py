"""Short-lived, authenticated Home Assistant camera overlays.

The browser receives only a Countertop image route. Home Assistant credentials, camera
entity IDs and addresses stay here on the server.
"""
import hmac
import json
import os
import re
import threading
import time
from collections import OrderedDict
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


ACTIVE = None
LAST_EVENT = {}
SEEN_EVENTS = OrderedDict()
WATCHED = {}
IMAGE_STATUS = {}
POLL_LOCK = threading.Lock()
POLL_AFTER = 0
LOCK = threading.Lock()
CLOCK = time.time
MAX_IMAGE_BYTES = 2_000_000
ENTITY_RE = re.compile(r"^camera\.[a-z0-9_]+$")
IMAGE_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _now(now):
    return float(CLOCK() if now is None else now)


def _sources():
    return sources_load().get("doorbells") or []


def _camera(camera_id):
    return next((item for item in _sources() if str(item.get("id") or "") == str(camera_id or "")), None)


def _duration(source):
    try:
        seconds = int(source.get("duration") or 30)
    except (TypeError, ValueError):
        seconds = 30
    return max(5, min(seconds, 300))


def _cooldown(source):
    try:
        seconds = int(source.get("cooldown") or 15)
    except (TypeError, ValueError):
        seconds = 15
    return max(0, min(seconds, 600))


def _active_view(active, now):
    return {"id": active["id"], "name": active["name"], "automatic": active["automatic"], "expiresAt": round(active["expiresAt"] * 1000),
            "interruptCooking": active["interruptCooking"], "night": active["night"]}


def _available():
    return [{"id": str(source.get("id") or ""), "name": str(source.get("name") or "Camera")}
            for source in _sources() if source.get("id") and ENTITY_RE.fullmatch(str(source.get("entity") or ""))]


def camera_active(now=None):
    """Return public overlay metadata and manual camera choices, never HA details."""
    instant = _now(now)
    if now is None:
        _poll_doorbells(instant)
    with LOCK:
        global ACTIVE
        if ACTIVE and ACTIVE["expiresAt"] <= instant:
            ACTIVE = None
        active = _active_view(ACTIVE, instant) if ACTIVE else None
    return {"active": active, "available": _available()}


def camera_health():
    instant = CLOCK()
    cameras = _available()
    with LOCK:
        return [dict(camera, **(IMAGE_STATUS.get(camera["id"]) or {}),
                     active=bool(ACTIVE and ACTIVE["id"] == camera["id"] and ACTIVE["expiresAt"] > instant)) for camera in cameras]


def _event_token():
    filename = os.environ.get("COUNTERTOP_CAMERA_EVENT_TOKEN_FILE")
    if not filename:
        return ""
    try:
        return Path(filename).read_text(encoding="utf-8").strip()[:4096]
    except (OSError, UnicodeError):
        return ""


def _authorized(headers):
    token = _event_token()
    value = (headers or {}).get("Authorization") or (headers or {}).get("authorization") or ""
    prefix = "Bearer "
    return bool(token and value.startswith(prefix) and hmac.compare_digest(value[len(prefix):].strip().encode(), token.encode()))


def _bounded_event(body):
    if not isinstance(body, dict) or set(body) - {"key", "event_id"}:
        return None
    key = body.get("key")
    event_id = body.get("event_id", "")
    if not isinstance(key, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", key) or not isinstance(event_id, str) or len(event_id) > 160:
        return None
    return key, event_id


def _activate(source, event_id, automatic, now):
    """Replace or extend the one visible overlay. There is no event queue."""
    global ACTIVE
    camera_id = str(source.get("id"))
    if automatic and event_id:
        key = (camera_id, event_id)
        if key in SEEN_EVENTS and now - SEEN_EVENTS[key] < 900:
            return False, ACTIVE
        SEEN_EVENTS[key] = now
        SEEN_EVENTS.move_to_end(key)
        while len(SEEN_EVENTS) > 128:
            SEEN_EVENTS.popitem(last=False)
    previous = LAST_EVENT.get(camera_id, 0)
    current = ACTIVE
    same_camera = bool(current and current["id"] == camera_id and current["expiresAt"] > now)
    if automatic and not same_camera and now - previous < _cooldown(source):
        return False, current
    active = {"id": camera_id, "name": str(source.get("name") or "Camera"), "eventId": event_id,
              "automatic": automatic, "expiresAt": now + _duration(source),
              "interruptCooking": bool(source.get("interruptCooking")), "night": bool(source.get("night"))}
    ACTIVE = active
    LAST_EVENT[camera_id] = now
    return True, active


def camera_event(headers, body, now=None):
    """Process POST /camera/event. Routes pass request headers and parsed JSON here."""
    if not _authorized(headers):
        return 401, {"error": "Unauthorized"}
    event = _bounded_event(body)
    if not event:
        return 400, {"error": "Expected key and optional event_id"}
    key, event_id = event
    source = next((item for item in _sources() if item.get("eventKey") and
                   hmac.compare_digest(str(item.get("eventKey")), key)), None)
    if not source or not ENTITY_RE.fullmatch(str(source.get("entity") or "")):
        return 403, {"error": "Camera event is not configured"}
    instant = _now(now)
    with LOCK:
        accepted, active = _activate(source, event_id, True, instant)
        if active and active["expiresAt"] <= instant:
            active = None
    return 202, {"accepted": accepted, "active": _active_view(active, instant) if active else None}


def camera_open(camera_id, event_id="", now=None):
    """Start a manual overlay after the caller has applied its own display/admin policy."""
    source = _camera(camera_id)
    if not source or not ENTITY_RE.fullmatch(str(source.get("entity") or "")):
        return 404, {"error": "Camera is not configured"}
    instant = _now(now)
    with LOCK:
        _, active = _activate(source, str(event_id or "manual")[:160], False, instant)
    return 202, {"active": _active_view(active, instant)}


def camera_dismiss(camera_id=""):
    """Clear the active overlay. A display client may dismiss only the overlay it sees."""
    global ACTIVE
    with LOCK:
        if ACTIVE and (not camera_id or ACTIVE["id"] == str(camera_id)):
            ACTIVE = None
    return {"ok": True}


def _ha_source(source):
    source_id = str(source.get("haSource") or "")
    return next((item for item in (sources_load().get("homeassistant") or [])
                 if str(item.get("id") or "") == source_id and item.get("url") and item.get("token")), None)


def _ha_origin(source):
    raw = str(source.get("url") or "").strip()
    if "://" not in raw:
        raw = "http://" + raw
    parsed = urlsplit(raw)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        return ""
    return urlunsplit((parsed.scheme, parsed.netloc, "", "", ""))


def _event_state(source, entity):
    origin = _ha_origin(source)
    if not origin or not re.fullmatch(r"event\.[a-z0-9_]+", entity):
        raise ValueError("invalid doorbell event entity")
    request = Request(origin + "/api/states/" + quote(entity, safe="._"),
                      headers={"Authorization": "Bearer " + source["token"], "Accept": "application/json"})
    with build_opener(_NoRedirect(), ProxyHandler({})).open(request, timeout=3) as response:
        return json.loads(response.read(32768)).get("state", "")


def _poll_doorbells(now):
    global POLL_AFTER
    if now < POLL_AFTER or not POLL_LOCK.acquire(blocking=False):
        return
    try:
        if now < POLL_AFTER:
            return
        POLL_AFTER = now + 5
        cameras = [s for s in _sources() if s.get("dingEntity") and s.get("id")][:8]
        current = {(s["id"], s["dingEntity"]) for s in cameras}
        for key in list(WATCHED):
            if key not in current:
                del WATCHED[key]
        for camera in cameras:
            key = (camera["id"], camera["dingEntity"])
            source = _ha_source(camera)
            if not source:
                continue
            old, retry, faults = WATCHED.get(key, (None, 0, 0))
            if now < retry:
                continue
            try:
                event = _event_state(source, camera["dingEntity"])
            except (OSError, ValueError, AttributeError):
                faults = min(4, faults + 1)
                WATCHED[key] = (old, now + 5 * 2 ** faults, faults)
                continue
            WATCHED[key] = (event, 0, 0)
            if old is None or event == old or not isinstance(event, str):
                continue
            try:
                at = datetime.fromisoformat(event.replace("Z", "+00:00")).timestamp()
            except (ValueError, OverflowError):
                continue
            if -5 <= now - at <= 25:
                with LOCK:
                    _activate(camera, event, True, now)
    finally:
        POLL_LOCK.release()


def _camera_image_fetch(ha_source, entity):
    """Fetch one Home Assistant camera-proxy image with no redirect or proxy support."""
    origin = _ha_origin(ha_source)
    if not origin or not ENTITY_RE.fullmatch(entity):
        raise ValueError("invalid camera source")
    request = Request(origin + "/api/camera_proxy/" + quote(entity, safe="._"), headers={
        "Authorization": "Bearer " + str(ha_source.get("token") or ""), "Accept": "image/jpeg,image/png,image/*",
        "User-Agent": "Countertop camera"})
    opener = build_opener(_NoRedirect(), ProxyHandler({}))
    with opener.open(request, timeout=8) as response:
        content_type = (response.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        try:
            length = int(response.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if content_type not in IMAGE_TYPES or length > MAX_IMAGE_BYTES:
            raise ValueError("unsupported image")
        image = response.read(MAX_IMAGE_BYTES + 1)
    if len(image) > MAX_IMAGE_BYTES:
        raise ValueError("image too large")
    return image, content_type


def camera_image(camera_id, now=None):
    """Fetch one current configured snapshot. A camera ID never becomes a general proxy."""
    instant = _now(now)
    with LOCK:
        active = ACTIVE
        if not active or active["expiresAt"] <= instant or active["id"] != str(camera_id):
            return 404, None, None
    source = _camera(camera_id)
    ha_source = _ha_source(source or {})
    if not source or not ha_source:
        return 404, None, None
    try:
        image, content_type = _camera_image_fetch(ha_source, str(source.get("entity") or ""))
    except (HTTPError, OSError, ValueError):
        with LOCK:
            IMAGE_STATUS.setdefault(camera_id, {}).update(ok=False)
        return 502, None, None
    with LOCK:
        IMAGE_STATUS[camera_id] = {"ok": True, "lastSuccess": instant}
    return 200, image, content_type


# Imported last to avoid a source module cycle at Countertop startup.
from server.sources import sources_load  # noqa: E402
