"""Sports: team schedules and scores (MLS stats, ESPN)."""
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse


# --- soccer: ESPN's public scoreboard, cached 10 minutes ---
TEAM_CACHES = {}           # "team|league|id" -> recent provider result and retry state
TEAM_LOCK = threading.Lock()
TEAM_STALE_SECONDS = 6 * 3600


def _score(v):
    # the scoreboard gives "2"; the team schedule gives {"value": 2.0, "displayValue": "2", ...}
    if isinstance(v, dict):
        v = v.get("displayValue", v.get("value"))
    if v is None or v == "":
        return None
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return str(v)


def _safe_logo(value):
    """Only pass ESPN's HTTPS image hosts through to a dashboard browser."""
    parsed = urlparse(str(value or ""))
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "https" and (host == "espncdn.com" or host.endswith(".espncdn.com")):
        return parsed.geturl()
    return ""


# --- MLS's own stats service (what the club sites use).
# It lists matches in seven-day windows, so each window is cached on its own: windows near today
# refresh often (every minute around kickoff), far ones rarely.
MLS_BASE = "https://stats-api.mlssoccer.com"
MLS_COMPS = [("MLS-COM-000001", "MLS"), ("MLS-COM-000002", "MLS Cup Playoffs"), ("MLS-COM-000006", "Leagues Cup"),
             ("MLS-COM-00002U", "U.S. Open Cup"), ("MLS-COM-00000K", "Champions Cup"), ("MLS-COM-000007", "Campeones Cup")]
MLS_SEASONS = {}     # (comp_id, year) -> (fetched_at, season_id or None)
MLS_WINDOWS = {}     # (season_id, comp_id, start) -> (fetched_at, rows)
MLS_LOCK = threading.Lock()


def _mls_get(path, params=None):
    from urllib.error import HTTPError
    from urllib.parse import urlencode
    url = MLS_BASE + path + ("?" + urlencode(params) if params else "")
    try:
        return _get_json(url, timeout=15)
    except HTTPError as e:
        if e.code == 404:          # MLS answers 404 for "nothing in this window"
            return None
        raise


def _mls_season(comp_id, year):
    with MLS_LOCK:
        hit = MLS_SEASONS.get((comp_id, year))
    if hit and time.time() - hit[0] < 12 * 3600:
        return hit[1]
    sid = None
    data = _mls_get("/competitions/%s/seasons" % comp_id) or {}
    for item in data.get("seasons") or []:
        if item.get("season") == year:
            sid = item.get("season_id")
    with MLS_LOCK:
        MLS_SEASONS[(comp_id, year)] = (time.time(), sid)
    return sid


def _mls_window(sid, comp_id, start, ttl):
    key = (sid, comp_id, start.isoformat())
    with MLS_LOCK:
        hit = MLS_WINDOWS.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    end = start + timedelta(days=6)
    data = _mls_get("/matches/seasons/%s" % sid, {
        "match_date[gte]": start.isoformat(), "match_date[lte]": end.isoformat(),
        "competition_id": comp_id, "per_page": "100", "sort": "planned_kickoff_time:asc"})
    rows = (data or {}).get("schedule") or []
    with MLS_LOCK:
        MLS_WINDOWS[key] = (time.time(), rows)
    return rows


def _mls_is_us(m, side, want):
    name = str(m.get(side + "_team_name") or m.get(side + "_team_short_name") or "")
    reserve = re.compile(r"\s(2|ii)$", re.I)          # MLS NEXT Pro reserve sides, e.g. "... 2" or "... II"
    if reserve.search(name.strip()) and not reserve.search(want):
        return False
    n = name.lower().replace(".", "")
    if want and (want in n or n in want):
        return True
    code = str(m.get(side + "_team_three_letter_code") or "").lower()
    return bool(code) and want == code               # the team's three-letter code also works, e.g. "SEA"


def _mls_games(team):
    from concurrent.futures import ThreadPoolExecutor
    want = team.lower().replace(".", "").strip()
    today = datetime.now().date()
    first = today - timedelta(days=today.weekday() + 14)
    starts = [first + timedelta(days=7 * i) for i in range(13)]            # two weeks back to ~11 weeks out
    near_kickoff = any(abs((datetime.fromisoformat(g["date"].replace("Z", "+00:00")).timestamp() - time.time())) < 4 * 3600
                       for g in (MLS_LAST.get("games") or []) if g.get("date"))
    jobs = []
    for comp_id, comp_name in MLS_COMPS:
        for year in sorted({today.year, (today + timedelta(days=80)).year}):
            sid = _mls_season(comp_id, year)
            if not sid:
                continue
            for st in starts:
                here = st <= today <= st + timedelta(days=6)
                ttl = 60 if (here and near_kickoff) else 900 if st <= today + timedelta(days=14) else 6 * 3600
                jobs.append((sid, comp_id, comp_name, st, ttl))
    if not jobs:
        raise RuntimeError("MLS: no season IDs found")
    games, errors = {}, []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [(j, pool.submit(_mls_window, j[0], j[1], j[3], j[4])) for j in jobs]
        for (sid, comp_id, comp_name, st, ttl), f in futs:
            try:
                rows = f.result()
            except Exception as e:
                errors.append("%s %s: %s" % (comp_name, st, e))
                continue
            for m in rows:
                home, away = _mls_is_us(m, "home", want), _mls_is_us(m, "away", want)
                if home == away:
                    continue
                st_raw = re.sub(r"[^a-z0-9]", "", str(m.get("match_status") or "").lower())
                done = st_raw in ("fulltime", "finished", "complete", "completed", "final", "ft", "afterpenalties", "afterextratime")
                live = st_raw in ("live", "inplay", "inprogress", "halftime", "firsthalf", "secondhalf", "extratime", "penalties")
                if st_raw in ("canceled", "cancelled", "postponed", "abandoned"):
                    continue
                hg, ag = m.get("home_team_goals"), m.get("away_team_goals")
                if (hg is None or ag is None) and re.fullmatch(r"\s*\d+\s*[:\-]\s*\d+\s*", str(m.get("result") or "")):
                    hg, ag = [int(x) for x in re.split(r"[:\-]", str(m["result"]))]
                us, them = (_score(hg), _score(ag)) if home else (_score(ag), _score(hg))
                kick = _iso_ts(m.get("planned_kickoff_time") or "")
                if not done and not live and kick and time.time() - kick > 3 * 3600 and us is not None:
                    done = True                    # MLS status words vary; a match with goals 3 h after kickoff is over
                if not done and not live:
                    us = them = None
                opp = (m.get("away_team_short_name") or m.get("away_team_name")) if home else \
                      (m.get("home_team_short_name") or m.get("home_team_name"))
                when = str(m.get("planned_kickoff_time") or "")
                if when and not re.search(r"(Z|[+-]\d\d:?\d\d)$", when):
                    when += "Z"
                minute = m.get("minute_of_play")
                note = comp_name if comp_name != "MLS" else ""
                if m.get("section_name") and comp_name != "MLS":
                    note = "%s · %s" % (comp_name, m["section_name"])
                games[m.get("match_id") or when + str(opp)] = {
                    "date": when, "home": home, "opp": opp or "?", "us": us, "them": them,
                    "done": done, "live": live, "clock": ("%s'" % minute) if (live and minute) else ("HT" if st_raw == "halftime" else ""),
                    "winner": (us > them) if (done and isinstance(us, int) and isinstance(them, int)) else None,
                    "note": note, "venue": m.get("stadium_name") or "", "status": m.get("match_status"),
                }
    out = sorted(games.values(), key=lambda g: g["date"])
    if errors and not out:
        raise RuntimeError("MLS: " + " | ".join(errors[:3]))
    MLS_LAST["games"] = out
    return out, errors


MLS_LAST = {}


_ESPN_ROOT = "https://site.api.espn.com/apis/site/v2/sports/"
_ESPN_COMPONENT = re.compile(r"^[a-z0-9.-]+$")


def _name_key(value):
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def _espn_league_path(league):
    """Keep old soccer league values working while accepting ESPN sport/league paths."""
    value = str(league or "usa.1").strip().lower()
    parts = value.split("/")
    if len(parts) == 1:
        parts.insert(0, "soccer")
    if len(parts) != 2 or not all(_ESPN_COMPONENT.fullmatch(part or "") for part in parts):
        raise ValueError("invalid ESPN league")
    return "/".join(parts)


def _espn_base(league):
    return _ESPN_ROOT + _espn_league_path(league) + "/"


def _espn_events(league, team, out, team_id=""):
    """Merge ESPN's near-term scoreboard with a configured team's complete schedule.

    Scoreboards are good for a live score but can omit unranked college teams. A stable
    ESPN team ID keeps their schedule present and the merge replaces stale schedule
    fields with the current scoreboard event when both endpoints know the same game.
    """
    base = _espn_base(league)
    now = datetime.now()
    d0, d1 = now - timedelta(days=4), now + timedelta(days=45)
    dates = "%s-%s" % (d0.strftime("%Y%m%d"), d1.strftime("%Y%m%d"))
    errors, board, schedule = [], [], []
    try:
        board = _get_json(base + "scoreboard?limit=100&dates=" + dates).get("events") or []
    except Exception as e:
        errors.append("scoreboard: " + str(e))

    resolved_id = str(team_id or "").strip() or _team_id(league, team)
    if not resolved_id:
        # A scoreboard event can still provide a stable ID for a legacy name-only source.
        for event in board:
            for competitor in ((event.get("competitions") or [{}])[0].get("competitors") or []):
                if _team_is(competitor, "", team):
                    resolved_id = str((competitor.get("team") or {}).get("id") or "")
                    break
            if resolved_id:
                break
    if resolved_id:
        for suffix in ("", "?seasontype=3"):
            try:
                schedule.extend(_get_json(base + "teams/%s/schedule%s" % (resolved_id, suffix)).get("events") or [])
            except Exception as e:
                errors.append("schedule%s: %s" % (suffix or " regular", e))
    elif not board:
        errors.append("team not found")

    merged = {}
    for event in schedule + board:
        event_id = str(event.get("id") or "")
        if not event_id:
            continue
        old = merged.get(event_id, {})
        combined = dict(old)
        combined.update(event)
        merged[event_id] = combined
    if not merged:
        raise RuntimeError(" | ".join(errors)[:300] or "ESPN returned no games")
    out["source"] = "espn"
    if errors:
        out["warnings"] = errors[:3]
    return list(merged.values()), resolved_id


def _iso_ts(v):
    try:
        v = str(v).replace("Z", "+00:00")
        d = datetime.fromisoformat(v)
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return d.timestamp()
    except Exception:
        return 0


TEAM_COLOR_CACHE = {}      # league -> (fetched_at, {id, name and directory indexes})
_HEX6 = re.compile(r"^[0-9a-fA-F]{6}$")


def _team_directory(league):
    """Return the cached ESPN team directory for one league without exposing URLs elsewhere."""
    now = time.time()
    hit = TEAM_COLOR_CACHE.get(league)
    if not hit or now - hit[0] > (86400 if hit[1] else 3600):
        directory = {"by_id": {}, "by_name": {}, "rows": []}
        try:
            for t in (_get_json(_espn_base(league) + "teams").get("sports", [{}])[0].get("leagues", [{}])[0].get("teams") or []):
                t = t.get("team") or {}
                main = str(t.get("color") or "")
                alt = str(t.get("alternateColor") or "")
                cols = ["#" + main.lower(), "#" + (alt if _HEX6.match(alt) else main).lower()] if _HEX6.match(main) else None
                row = {"id": str(t.get("id") or ""), "name": t.get("displayName") or "",
                       "shortName": t.get("shortDisplayName") or t.get("name") or "",
                       "abbreviation": t.get("abbreviation") or "", "logo": _safe_logo(t.get("logo")), "colors": cols}
                if not row["name"]:
                    continue
                if row["id"]:
                    directory["rows"].append(row)
                    directory["by_id"][row["id"]] = row
                for key in (t.get("displayName"), t.get("shortDisplayName"), t.get("abbreviation")):
                    if key:
                        directory["by_name"][_name_key(key)] = row
        except Exception:
            directory = {}
        hit = TEAM_COLOR_CACHE[league] = (now, directory)
    return hit[1]


def team_directory(league, query="", limit=50):
    """A bounded, stable-ID directory for Controls' favorite-team search."""
    try:
        rows = list(_team_directory(league).get("rows") or [])
    except Exception:
        return []
    want = _name_key(query)
    if want:
        rows = [row for row in rows if want in _name_key(row["name"]) or want in _name_key(row["shortName"])
                or want in _name_key(row["abbreviation"])]
    return rows[:max(1, min(int(limit or 50), 100))]


def _team_id(league, team):
    directory = _team_directory(league)
    want = _name_key(team)
    row = directory.get("by_name", {}).get(want)
    if row:
        return row["id"]
    if len(want) >= 3:
        for name, candidate in directory.get("by_name", {}).items():
            if want in name or name in want:
                return candidate["id"]
    return ""


def team_colors(league, team, team_id=""):
    """Return ESPN team colors, or None so the tile can keep its normal palette."""
    directory = _team_directory(league)
    row = directory.get("by_id", {}).get(str(team_id or ""))
    if row is None:
        row = directory.get("by_name", {}).get(_name_key(team))
    if row is None and len(_name_key(team)) >= 3:
        for name, candidate in directory.get("by_name", {}).items():
            if _name_key(team) in name or name in _name_key(team):
                row = candidate
                break
    if row:
        return row.get("colors")
    return None


def _team_is(competitor, team_id, team):
    candidate = competitor.get("team") or {}
    if team_id and str(candidate.get("id") or "") == str(team_id):
        return True
    want = _name_key(team)
    return bool(want) and want in (_name_key(candidate.get("displayName")) or _name_key(candidate.get("shortDisplayName")))


def _broadcasts(comp):
    names = []
    for group in (comp.get("geoBroadcasts") or []) + (comp.get("broadcasts") or []):
        media = group.get("media") if isinstance(group, dict) else group
        if isinstance(media, dict):
            media = [media]
        for item in media or []:
            if isinstance(item, str):
                names.append(item)
            elif isinstance(item, dict):
                names.append(item.get("shortName") or item.get("name") or "")
        if isinstance(group, dict):
            names.extend(group.get("names") or [])
    return ", ".join(dict.fromkeys(str(name) for name in names if name))


def _rank(competitor):
    value = ((competitor.get("curatedRank") or {}).get("current"))
    try:
        value = int(value)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _espn_game(event, team, team_id):
    comp = (event.get("competitions") or [{}])[0]
    competitors = comp.get("competitors") or []
    me = next((row for row in competitors if _team_is(row, team_id, team)), None)
    if not me:
        return None
    opponent = next((row for row in competitors if row is not me), {})
    status_type = (comp.get("status") or event.get("status") or {}).get("type") or {}
    state = str(status_type.get("state") or "").lower()
    status = status_type.get("shortDetail") or status_type.get("detail") or status_type.get("description") or ""
    status_key = _name_key(" ".join([state, status, str(status_type.get("name") or "")]))
    canceled = "cancel" in status_key or "abandon" in status_key
    postponed = "postpon" in status_key
    live = state == "in" and not canceled
    done = bool(status_type.get("completed")) and not canceled
    us, them = _score(me.get("score")), _score(opponent.get("score"))
    if not live and not done:
        us = them = None
    winner = me.get("winner")
    if winner is None and done and isinstance(us, int) and isinstance(them, int):
        winner = us > them
    notes = " ".join(note.get("headline", "") for note in (comp.get("notes") or []))
    rank = {"team": _rank(me), "opponent": _rank(opponent)}
    return {"id": str(event.get("id") or ""), "date": event.get("date"), "home": me.get("homeAway") == "home",
            "opp": (opponent.get("team") or {}).get("shortDisplayName") or (opponent.get("team") or {}).get("displayName") or "?",
            "logo": _safe_logo((me.get("team") or {}).get("logo")), "oppLogo": _safe_logo((opponent.get("team") or {}).get("logo")),
            "us": us, "them": them, "done": done, "live": live, "canceled": canceled, "postponed": postponed,
            "clock": status if live else "", "status": status, "winner": winner, "note": notes,
            "venue": (comp.get("venue") or {}).get("fullName") or "", "broadcast": _broadcasts(comp), "rank": rank}


def _team_ttl(data, now):
    next_game = data.get("next") or {}
    return 60 if next_game.get("live") or abs(_iso_ts(next_game.get("date")) - now) < 3 * 3600 else 600


def _cached_team(entry, stale=False, error=""):
    """Give callers an isolated status view without mutating the last good result."""
    out = dict(entry["data"])
    provider = dict(out.get("provider") or {})
    provider.update({"lastSuccess": round(entry.get("success", 0)), "stale": bool(stale)})
    if entry.get("retry"):
        provider["retryAfter"] = round(entry["retry"])
    out["provider"] = provider
    out["stale"] = bool(stale)
    if stale:
        out["error"] = error or "Sports are temporarily unavailable. Showing the last update."
    return out


def _fetch_team(team, league, team_id):
    out = {"team": team, "teamId": team_id, "league": league, "next": None, "last": None, "error": None}
    try:
        games = None
        if league == "usa.1":
            try:
                games, warn = _mls_games(team)
                out["source"] = "mls"
                if warn:
                    out["warnings"] = warn[:3]
                if not games:
                    games = None
            except Exception as e:
                out["mls_error"] = str(e)[:200]
        if games is None:
            events, resolved_id = _espn_events(league, team, out, team_id)
            if resolved_id:
                out["teamId"] = resolved_id
            games = [game for game in (_espn_game(event, team, out["teamId"]) for event in events) if game]
        games.sort(key=lambda g: g["date"] or "")
        done = [g for g in games if g["done"]]
        upcoming = [g for g in games if not g["done"] and not g.get("canceled") and
                    (g["live"] or _iso_ts(g["date"]) > time.time() - 3 * 3600)]
        out["last"] = done[-1] if done else None
        out["next"] = upcoming[0] if upcoming else None
        out["upcoming"] = upcoming[:5]
    except Exception as e:
        raise RuntimeError(str(e)[:200])
    try:
        out["colors"] = team_colors(league, team, out["teamId"])
    except Exception:
        out["colors"] = None
    try:
        row = _team_directory(league).get("by_id", {}).get(out["teamId"])
        out["logo"] = row.get("logo") if row else ""
    except Exception:
        out["logo"] = ""
    out["empty"] = not games
    out["provider"] = {"name": "MLS" if out.get("source") == "mls" else "ESPN", "stale": False}
    out["stale"] = False
    return out


def sports_health(sources):
    out = []
    with TEAM_LOCK:
        for src in sources:
            name, league = src.get("name") or "", src.get("league") or "usa.1"
            team_id = str(src.get("teamId") or src.get("team_id") or "")
            entry = TEAM_CACHES.get(name + "|" + league + "|" + team_id) or {}
            data = entry.get("data") or {}
            out.append({"name": name, "provider": (data.get("provider") or {}).get("name") or "ESPN",
                        "lastSuccess": entry.get("success") or None, "stale": bool(entry.get("fails"))})
    return out


def team_matches(sid=""):
    T = sources_load().get("teams") or []
    src = next((t for t in T if t.get("id") == sid), T[0] if T else None)
    if not src:
        return {"team": "", "next": None, "last": None, "upcoming": [], "empty": True, "error": "no team set up"}
    team, league = src.get("name") or "", src.get("league") or "usa.1"
    team_id = str(src.get("teamId") or src.get("team_id") or "")
    key = team + "|" + league + "|" + team_id
    now = time.time()
    with TEAM_LOCK:
        entry = TEAM_CACHES.setdefault(key, {"at": 0, "success": 0, "retry": 0, "fails": 0, "data": None, "refreshing": False})
        if entry["data"] and now - entry["at"] < _team_ttl(entry["data"], now):
            return _cached_team(entry)
        if entry["data"] and now < entry["retry"]:
            return _cached_team(entry, stale=True)
        if entry["refreshing"]:
            if entry["data"]:
                return _cached_team(entry, stale=True)
            return {"team": team, "teamId": team_id, "league": league, "next": None, "last": None,
                    "upcoming": [], "empty": False, "loading": True, "error": None}
        entry["refreshing"] = True
    try:
        fresh = _fetch_team(team, league, team_id)
    except Exception:
        with TEAM_LOCK:
            entry["refreshing"] = False
            entry["fails"] += 1
            entry["retry"] = now + min(300, 15 * (2 ** min(entry["fails"], 4)))
            if entry["data"] and now - entry["success"] <= TEAM_STALE_SECONDS:
                return _cached_team(entry, stale=True)
        return {"team": team, "teamId": team_id, "league": league, "next": None, "last": None,
                "upcoming": [], "empty": False, "stale": False, "error": "Sports are temporarily unavailable.",
                "provider": {"name": "ESPN", "stale": False}}
    with TEAM_LOCK:
        entry.update(at=now, success=now, retry=0, fails=0, data=fresh, refreshing=False)
        return _cached_team(entry)


# names used only inside functions: imported last, so these modules can use each other
from server.core import _get_json  # noqa: E402
from server.sources import sources_load  # noqa: E402
