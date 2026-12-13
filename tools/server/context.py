"""Evaluate dashboard page rules against local time and configured data sources."""
import re
import threading
from collections import deque
from datetime import date, datetime, timedelta


SCHEDULE, SPORT, HOME = "Schedule", "Favorite team", "Home Assistant state"
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
HISTORY = deque(maxlen=24)
LOCK = threading.Lock()


def _minutes(value):
    if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value or ""):
        raise ValueError("Use 24-hour times like 06:30 or 22:00.")
    h, m = map(int, value.split(":"))
    return h * 60 + m


def _integer(value, default, low, high):
    n = int(value or str(default))
    if not low <= n <= high:
        raise ValueError(f"Enter a number from {low} to {high}.")
    return n


def _weekdays(value):
    result = set(filter(None, re.split(r"[\s,]+", (value or "").strip().lower())))
    if result - set(DAYS):
        raise ValueError("Use Mon, Tue, Wed, Thu, Fri, Sat or Sun.")
    return result


def _dates(rule):
    start = date.fromisoformat(rule["dateFrom"]) if rule.get("dateFrom") else date.min
    end = date.fromisoformat(rule["dateUntil"]) if rule.get("dateUntil") else date.max
    if start > end:
        raise ValueError("The first date must be before the last date.")
    return start, end


def _page_ids(cfg):
    pages = cfg["modules"].get("pages") or {}
    return {p["id"] for p in (pages.get("settings") or {}).get("items", []) if p.get("on") is not False} | {"main"}


def validate(rule, sources, cfg):
    if rule.get("page") not in _page_ids(cfg):
        raise ValueError("Choose an enabled dashboard page.")
    _integer(rule.get("priority"), 0, -1000, 1000)
    _dates(rule)
    _weekdays(rule.get("days"))
    trigger = rule.get("trigger") or SCHEDULE
    if trigger == SCHEDULE:
        _minutes(rule.get("start"))
        _minutes(rule.get("until"))
    elif trigger == SPORT:
        if rule.get("team") not in {s["id"] for s in sources.get("teams", [])}:
            raise ValueError("Choose a configured sports team.")
        _integer(rule.get("lead"), 30, 0, 360)
    elif trigger == HOME:
        if rule.get("haSource") not in {s["id"] for s in sources.get("homeassistant", [])}:
            raise ValueError("Choose a Home Assistant connection.")
        if not re.fullmatch(r"[a-z_]+\.[a-z0-9_]+", rule.get("entity") or "") or not rule.get("state"):
            raise ValueError("Enter a Home Assistant entity and its exact state.")
    else:
        raise ValueError("Choose a supported rule trigger.")


def _matches_date(rule, day):
    left, right = _dates(rule)
    days = _weekdays(rule.get("days"))
    return left <= day <= right and (not days or DAYS[day.weekday()] in days)


def scheduled(rule, now):
    start, end = _minutes(rule.get("start")), _minutes(rule.get("until"))
    current = now.hour * 60 + now.minute
    if start < end:
        return start <= current < end and _matches_date(rule, now.date())
    if current >= start:
        return _matches_date(rule, now.date())
    return current < end and _matches_date(rule, now.date() - timedelta(days=1))


def evaluate(rules, valid_pages, now, sport, home):
    available = []
    upcoming = None
    for rule in rules[:50]:
        if rule.get("disabled") or rule.get("page") not in valid_pages:
            continue
        try:
            trigger = rule.get("trigger") or SCHEDULE
            if trigger == SCHEDULE:
                active = scheduled(rule, now)
                minute = _minutes(rule.get("start"))
                for offset in range(8):
                    day = now.date() + timedelta(days=offset)
                    begins = datetime.combine(day, datetime.min.time(), tzinfo=now.tzinfo) + timedelta(minutes=minute)
                    if begins > now and _matches_date(rule, day):
                        if upcoming is None or begins < upcoming:
                            upcoming = begins
                        break
            elif not _matches_date(rule, now.date()):
                active = False
            elif trigger == SPORT:
                active = sport(rule, now)
            elif trigger == HOME:
                active = home(rule)
            else:
                continue
            if active:
                available.append((rule, _integer(rule.get("priority"), 0, -1000, 1000)))
        except (KeyError, ValueError, TypeError, OSError):
            continue
    available.sort(key=lambda row: (row[0].get("trigger") != SCHEDULE and bool(row[0].get("trigger")), row[1], row[0]["id"]), reverse=True)
    base = next((r for r, _ in available if (r.get("trigger") or SCHEDULE) == SCHEDULE), None)
    return {"effective": _view(available[0][0]) if available else None, "scheduled": _view(base),
            "nextAt": upcoming.isoformat() if upcoming else None}


def _view(rule):
    if not rule:
        return None
    return {"id": rule["id"], "name": rule["name"], "page": rule["page"], "night": bool(rule.get("night")),
            "override": bool(rule.get("override")), "trigger": rule.get("trigger") or SCHEDULE}


def decision():
    from server.config import config_load
    from server.feeds.sports import _iso_ts, team_matches
    from server.homeassistant import ha_view
    from server.sources import sources_load
    src = sources_load()
    now = datetime.now().astimezone()

    def sport(rule, at):
        if not any(t.get("id") == rule.get("team") for t in src.get("teams", [])):
            return False
        data = team_matches(rule["team"])
        game = data.get("next") or {}
        if data.get("error") or game.get("postponed") or game.get("canceled") or game.get("done"):
            return False
        return bool(game.get("live") or 0 <= _iso_ts(game.get("date")) - at.timestamp() <= _integer(rule.get("lead"), 30, 0, 360) * 60)

    def home(rule):
        if not any(h.get("id") == rule.get("haSource") for h in src.get("homeassistant", [])):
            return False
        data = ha_view(rule["haSource"], [rule["entity"]])
        states = data.get("states") or []
        return bool(states and states[0].get("state") == rule["state"] and not data.get("error"))

    rules = src.get("contextRules", [])
    return dict(evaluate(rules, _page_ids(config_load()), now, sport, home), enabled=any(not r.get("disabled") for r in rules))


def note(body):
    page = str(body.get("page") or "")[:80]
    mode = body.get("mode")
    if mode not in ("manual", "automatic", "cooking", "camera", "night") or not re.fullmatch(r"[a-zA-Z0-9_:-]+", page):
        return
    record = {"page": page, "mode": mode, "rule": str(body.get("rule") or "")[:12]}
    with LOCK:
        if not HISTORY or any(record[k] != HISTORY[0][k] for k in record):
            HISTORY.appendleft(dict(record, at=datetime.now().astimezone().isoformat()))


def history():
    with LOCK:
        return list(HISTORY)
