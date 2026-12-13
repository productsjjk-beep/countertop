"""Read-only KolbHub Meals feeds, restricted to explicitly trusted origins."""
import json
import os
import re
import threading
import time
from collections import OrderedDict
from datetime import date, datetime, timedelta
from hashlib import sha256
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


SERVICE = "KolbHub Meals"
ID = re.compile(r"[a-zA-Z0-9_-]{1,80}")
PLAN_STATUS = {}
_CACHE = OrderedDict()
_LOCK = threading.Lock()
_STALE_AGE = 2 * 3600


class _NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = build_opener(ProxyHandler({}), _NoRedirects())


def _origin(value):
    try:
        u = urlsplit((value or "").strip())
        if (u.scheme not in ("http", "https") or not u.hostname or u.username is not None or u.password is not None
                or u.path not in ("", "/") or u.query or u.fragment or u.port == 0):
            return ""
        return f"{u.scheme}://{u.netloc.lower()}"
    except ValueError:
        return ""


def trusted_origin(value):
    origin = _origin(value)
    allowed = {_origin(v) for v in os.environ.get("COUNTERTOP_TRUSTED_MEALS_ORIGINS", "").split(",")}
    if not origin or origin not in allowed:
        raise ValueError("The Meals address must match a trusted origin configured on the server.")
    return origin


def interval(src):
    try:
        return max(30, min(1800, int(src.get("refresh") or 60)))
    except (TypeError, ValueError):
        return 60


def get_source(sid=""):
    from server.sources import sources_load
    options = [s for s in sources_load().get("recipes", []) if s.get("service") == SERVICE]
    return next((s for s in options if not sid or s.get("id") == sid), None)


def _request(src, path, params):
    base = trusted_origin(src.get("baseUrl"))
    token = src.get("key") or ""
    if not token:
        raise ValueError("Add the read-only Meals credential in Setup.")
    request = Request(base + "/api/integrations/" + path + ("?" + urlencode(params) if params else ""),
                      headers={"Accept": "application/json", "Authorization": "Bearer " + token})
    with _OPENER.open(request, timeout=5) as response:
        if response.headers.get_content_type() != "application/json":
            raise ValueError("Unexpected Meals response")
        data = response.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError("Meals response is too large")
    result = json.loads(data)
    if not isinstance(result, dict):
        raise ValueError("Unexpected Meals response")
    return result


def _error(exc):
    if isinstance(exc, HTTPError) and exc.code in (401, 403):
        return "KolbHub Meals did not accept the read-only credential."
    return "KolbHub Meals is unavailable."


def _identity(src):
    return (src.get("id") or "", src.get("baseUrl") or "", sha256((src.get("key") or "").encode()).digest())


def _read(src, path, params=None, validate=None, record=False):
    key = (_identity(src), path, tuple(sorted((params or {}).items())))
    now = time.monotonic()
    with _LOCK:
        entry = _CACHE.get(key)
        if entry is None:
            if len(_CACHE) >= 128:
                unused = next((k for k, value in _CACHE.items() if not value.get("busy")), None)
                if unused is None:
                    return None, "KolbHub Meals is syncing.", None
                del _CACHE[unused]
            entry = _CACHE[key] = {"data": None, "good": 0, "checked": 0, "retry": 0, "error": "", "failures": 0, "busy": False}
        _CACHE.move_to_end(key)
        if entry["busy"] or now < entry["retry"]:
            return _cached_result(entry, now)
        entry["busy"] = True
    missing = False
    try:
        data = _request(src, path, params)
        if validate and not validate(data):
            raise ValueError("Unexpected Meals format")
        error = ""
    except (OSError, ValueError) as exc:
        data, error = None, _error(exc)
        missing = isinstance(exc, HTTPError) and exc.code == 404 and path.startswith("countertop/recipes/")
        if missing:
            error = "This recipe is no longer available."
    now = time.monotonic()
    with _LOCK:
        entry["busy"] = False
        if not error:
            entry.update(data=data, good=now, checked=time.time(), retry=now + interval(src), error="", failures=0)
        elif missing:
            entry.update(data=None, good=0, checked=0, retry=now + interval(src), error=error, failures=0)
        else:
            failures = min(entry["failures"] + 1, 6)
            entry.update(retry=now + min(300, 10 * 2 ** (failures - 1)), error=error, failures=failures)
        if record:
            sid = src.get("id") or ""
            last = PLAN_STATUS.get(sid) or {}
            PLAN_STATUS[sid] = {"name": src.get("name") or SERVICE, "service": SERVICE,
                                "at": (last.get("at") or 0) if error else entry["checked"],
                                "ok": not error, "error": error or ""}
        return _cached_result(entry, now)


def _cached_result(entry, now):
    data = entry["data"] if now - entry["good"] <= _STALE_AGE else None
    return data, entry["error"] or ("KolbHub Meals is syncing." if data is None else ""), entry["checked"] or None


def _with_state(data, error, last):
    return dict(data or {}, error=error or None, stale=bool(data is not None and error), checkedAt=last)


def _day(value):
    got = date.fromisoformat(value)
    if value != got.isoformat():
        raise ValueError("Use a date in YYYY-MM-DD format.")
    return got


def meal_plan(sid="", start="", days=7, today=False):
    src = get_source(sid)
    if not src:
        return _with_state(None, "Connect KolbHub Meals in Setup.", None)
    if today:
        # Resolve the source's household date on every refresh. Reject a cached response from the previous local day.
        day = datetime.now().date().isoformat()
        data, error, last = _read(src, "countertop/today", validate=lambda d: isinstance(d.get("date"), str), record=True)
        if error and data and data.get("date") != day:
            data = None
    else:
        days = int(days)
        if not 1 <= days <= 31:
            raise ValueError("Select between 1 and 31 days.")
        d = _day(start) if start else datetime.now().date() - timedelta(days=datetime.now().weekday())
        data, error, last = _read(src, "countertop/week", {"start": d.isoformat(), "days": days},
                                  validate=lambda p: p.get("start") == d.isoformat() and isinstance(p.get("days"), list), record=True)
    return _with_state(data, error, last)


def meal_recipe(sid, recipe_id, version=""):
    if not ID.fullmatch(recipe_id) or (version and not ID.fullmatch(version)):
        raise ValueError("Invalid recipe identifier.")
    src = get_source(sid)
    if not src:
        return _with_state(None, "Connect KolbHub Meals in Setup.", None)
    data, error, last = _read(src, "countertop/recipes/" + quote(recipe_id, safe=""), {"version_id": version} if version else {},
                              validate=lambda r: r.get("id") == recipe_id and isinstance(r.get("ingredients"), list))
    return {"recipe": data, "error": error or None, "stale": bool(data and error), "checkedAt": last}


def compatibility(src, operation, params=None):
    fields = {"categories": "categories", "filter": "meals", "lookup": "meals"}
    field = fields[operation]
    data, error, _ = _read(src, "themealdb/" + operation + ".php", params,
                           validate=lambda r: field in r and (r[field] is None or isinstance(r[field], list)))
    if data is None:
        raise ValueError(error)
    return data.get(field) or []


def connection_test(src):
    try:
        j = _request(src, "themealdb/categories.php", None)
        if "categories" not in j or (j["categories"] is not None and not isinstance(j["categories"], list)):
            raise ValueError("Unexpected Meals response")
        week = _request(src, "countertop/week", {"days": 1})
        if not isinstance(week.get("days"), list):
            raise ValueError("Unexpected Meals response")
        return {"ok": True, "detail": "KolbHub Meals · %d recipe categories · approved plan accessible" % len(j["categories"] or [])}
    except (OSError, ValueError) as exc:
        return {"ok": False, "error": _error(exc)}


def calendar_sources(sources):
    return [dict(id=s["id"], name=s.get("name") or SERVICE, color=s.get("calendarColor") or "")
            for s in sources if s.get("service") == SERVICE and s.get("calendar") and s.get("id")]


def calendar_events(sources, want):
    found, errors = [], []
    start = datetime.now().date()
    for src in calendar_sources(sources):
        if want and src["id"] not in want:
            continue
        plan = meal_plan(src["id"], start.isoformat(), 31)
        if plan.get("error"):
            errors.append(plan["error"])
        for day in plan.get("days") or []:
            dinner = day.get("dinner")
            if dinner:
                found.append({"id": dinner["event_id"], "summary": dinner["name"], "start": day["date"], "end": None,
                              "location": "", "allDay": True, "cal": src["id"], "color": src["color"], "stale": plan["stale"]})
    return found, errors
