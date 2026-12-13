"""Sources: connections set up once in Setup (calendars, lists, teams, albums, cams, Home Assistant, recipes) and picked by tiles."""
import json
import os
import re
import threading
import uuid
from urllib.parse import urlsplit
from server import context
from server.core import WORK
from server.feeds.kolbhub import SERVICE as KOLBHUB_SRC, trusted_origin


# ---------- Sources: connections set up once (Setup in Controls) and picked by tiles ----------
# work/sources.json, readable only by this user. Fields marked secret (a calendar's private link) are write-only:
# the browser never gets them back, only that one is set.
SOURCES_FILE = WORK / "sources.json"
SOURCES_LOCK = threading.Lock()
PUSHED = "Sent from another app"
FROM_URL = "A web address"
MEALDB_SRC, SPOON_SRC = "TheMealDB", "Spoonacular"
SOURCE_KINDS = {
    "calendars": {"title": "Calendars", "one": "calendar",
        "desc": "Calendars your tiles can show: Google, iCloud, Outlook or any calendar with a private iCal link.",
        "fields": {
            "name": {"label": "Name", "type": "text", "help": "Shown in tile settings, e.g. Family or Work"},
            "color": {"label": "Color", "type": "color", "help": "Events from this calendar get this color"},
            "url": {"label": "Private iCal link", "type": "text", "secret": True,
                    "help": "Starts with webcal:// or https:// and usually ends in .ics. Google: Settings, your calendar, Secret address in iCal format. iCloud: share the calendar as a Public Calendar and copy its link. It stays on the dashboard server and is never shown again."}}},
    "lists": {"title": "Lists", "one": "list",
        "desc": "Shopping or to-do lists for the List tile.",
        "fields": {
            "name": {"label": "Name", "type": "text"},
            "kind": {"label": "Kept in", "type": "choice", "choices": ["This dashboard", "Apple Reminders", PUSHED, FROM_URL],
                     "help": "This dashboard: add and tick items right in Controls → Lists, on the List tile, or from the phone page at /list. Apple Reminders: mirrors a Reminders list (only when the dashboard server runs on a Mac). " + PUSHED + ": another app sends the list here, e.g. Reminders Sync in the Countertop Mac app (updates within seconds) or an iPhone Shortcut. " + FROM_URL + ": the server reads a list that is published online (plain text, a Markdown checklist, JSON or iCal to-dos) every few minutes. See docs/list-sync.md."},
            "daily": {"label": "Clear the ticks every day at 00:00", "type": "bool", "when": {"kind": "This dashboard"},
                      "help": "A daily checklist: the ticks are cleared overnight while the items stay, so the same list is ready every morning."},
            "remName": {"label": "Reminders list name", "type": "text", "help": "Exactly as it appears in the Reminders app", "when": {"kind": "Apple Reminders"}},
            "pushKey": {"label": "Sync key", "type": "text", "when": {"kind": PUSHED},
                        "help": "Made for you when you save. Paste it into Reminders Sync in the Mac app or your Shortcut; anyone on your network with this key can replace the list."},
            "url": {"label": "Address of the list", "type": "text", "secret": True, "when": {"kind": FROM_URL},
                    "help": "A link that shows the list: plain text with one item per line, a Markdown checklist, JSON, or an iCal (.ics) file of to-dos. Checked-off items are skipped. It stays on the server and is never shown again."}}},
    "teams": {"title": "Sports teams", "one": "team",
        "desc": "Choose favorite teams for scores, upcoming games and the calendar.",
        "fields": {
            "name": {"label": "Team", "type": "text", "help": "The team's full name as ESPN writes it, e.g. Seattle Sounders FC"},
            "league": {"label": "League", "type": "choice", "choices": [["usa.1", "MLS"], ["usa.nwsl", "NWSL"], ["usa.usl.1", "USL Championship"], ["mex.1", "Liga MX"],
                       ["eng.1", "Premier League"], ["esp.1", "LaLiga"], ["ger.1", "Bundesliga"], ["ita.1", "Serie A"], ["fra.1", "Ligue 1"], ["uefa.champions", "Champions League"],
                       ["football/nfl", "NFL"], ["football/college-football", "NCAA football"], ["basketball/nba", "NBA"],
                       ["basketball/mens-college-basketball", "NCAA men's basketball"]]},
            "teamId": {"label": "ESPN team ID", "type": "text", "help": "Find a team below to fill in its stable ID."},
            "hideCalendar": {"label": "Hide this team from calendars", "type": "bool"}}},
    "albums": {"title": "Photo albums", "one": "album",
        "desc": "Photo albums and folders for the Photo frame tile and the Photos background: iCloud, a local folder, Nextcloud or ownCloud, Immich, Plex, Jellyfin or PhotoPrism.",
        "fields": {
            "name": {"label": "Name", "type": "text"},
            "kind": {"label": "Kept in", "type": "choice",
                     "choices": ["iCloud shared album", "Local folder", "Nextcloud / ownCloud", "Immich", "Plex", "Jellyfin", "PhotoPrism"],
                     "help": "Pick where your photos live. For local folders and self-hosted servers, this server fetches the photos so keys and passwords stay off the screen."},
            "url": {"label": "iCloud shared album link", "type": "text",
                    "when": {"kind": ["iCloud shared album", "Nextcloud / ownCloud"]},
                    "labelBy": {
                        "iCloud shared album": "iCloud shared album link",
                        "Nextcloud / ownCloud": "Shared folder link",
                    },
                    "helpBy": {
                        "iCloud shared album": "In Photos: open the shared album, tap the people icon, turn on Public Website and copy the link. Works with both newer photos.icloud.com and older icloud.com/sharedalbum links. A shared Photo Library has no public link and can't be used.",
                        "Nextcloud / ownCloud": "Share a folder as a public link and paste it here, e.g. https://cloud.example.com/s/AbCdEf123. This server fetches the photos so the screen never talks to your cloud directly.",
                    },
                    "help": "In Photos: open the shared album, tap the people icon, turn on Public Website and copy the link."},
            "password": {"label": "Share password (optional)", "type": "text", "secret": True,
                         "when": {"kind": "Nextcloud / ownCloud"},
                         "help": "Leave blank if the shared folder has no password. It stays on the dashboard server and is never shown again."},
            "path": {"label": "Folder path", "type": "text", "when": {"kind": "Local folder"},
                     "help": "A folder on the computer running Countertop, e.g. /photos or /home/pi/Pictures. In Docker or Unraid, mount your photo folder into the container first (for example at /photos)."},
            "subdirs": {"label": "Include subfolders", "type": "bool",
                        "when": {"kind": ["Local folder", "Nextcloud / ownCloud"]},
                        "help": "Also show photos kept inside subfolders."},
            "server": {"label": "Server address", "type": "text",
                       "when": {"kind": ["Immich", "Plex", "Jellyfin", "PhotoPrism"]},
                       "labelBy": {
                           "Immich": "Immich address",
                           "Plex": "Plex address",
                           "Jellyfin": "Jellyfin address",
                           "PhotoPrism": "PhotoPrism address",
                       },
                       "helpBy": {
                           "Immich": "Where you open Immich, e.g. http://192.168.1.20:2283. If Countertop runs in Docker, use the IP address: names ending in .local often don't work there.",
                           "Plex": "Where you open Plex, e.g. http://192.168.1.20:32400. In Docker, use the IP address rather than a .local name.",
                           "Jellyfin": "Where you open Jellyfin, e.g. http://192.168.1.20:8096. In Docker, use the IP address rather than a .local name.",
                           "PhotoPrism": "Where you open PhotoPrism, e.g. http://192.168.1.20:2342. In Docker, use the IP address rather than a .local name.",
                       },
                       "help": "Where you open the photo server on your home network."},
            "apiKey": {"label": "API key", "type": "text", "secret": True,
                       "when": {"kind": ["Immich", "Plex", "Jellyfin", "PhotoPrism"]},
                       "labelBy": {
                           "Immich": "Immich API key",
                           "Plex": "Plex token",
                           "Jellyfin": "Jellyfin API key",
                           "PhotoPrism": "PhotoPrism access token",
                       },
                       "helpBy": {
                           "Immich": "In Immich: your account → API keys → New API key. Name it Countertop and paste it here. It stays on the dashboard server and is never shown again.",
                           "Plex": "Your X-Plex-Token (open any item in Plex → Get Info → View XML, and copy the X-Plex-Token value from the address bar). It stays on the server and is never shown again.",
                           "Jellyfin": "In Jellyfin: Dashboard → API Keys → + to make a key named Countertop. It stays on the dashboard server and is never shown again.",
                           "PhotoPrism": "An app password or API access token from Settings → Account → Apps and Devices (leave blank only if your PhotoPrism runs in public mode). It stays on the server and is never shown again.",
                       },
                       "help": "Stays on the dashboard server and is never shown again."},
            "album": {"label": "Album name", "type": "text",
                      "when": {"kind": ["Immich", "Plex", "Jellyfin", "PhotoPrism"]},
                      "labelBy": {
                          "Immich": "Immich album name",
                          "Plex": "Library or album name (optional)",
                          "Jellyfin": "Folder or album name (optional)",
                          "PhotoPrism": "Album name (optional)",
                      },
                      "helpBy": {
                          "Immich": "Exactly as the album is named in Immich. Make one just for the dashboard if you like.",
                          "Plex": "The name of a Plex photo library, album, collection or photo playlist. Leave blank to use the first photo library.",
                          "Jellyfin": "The name of a Jellyfin photo library, folder or album. Leave blank to show photos from across Jellyfin.",
                          "PhotoPrism": "Exactly as the album is named in PhotoPrism (or leave blank to show photos from your library).",
                      },
                      "help": "Exactly as the album is named on your photo server."}}},
    "homeassistant": {"title": "Home Assistant", "one": "Home Assistant",
        "desc": "Your Home Assistant, for the Home and Sensor tiles: show lights, doors and sensors, and switch lights and scenes from the screen.",
        "fields": {
            "name": {"label": "Name", "type": "text", "help": "Shown in tile settings, e.g. Home"},
            "url": {"label": "Address", "type": "text",
                    "help": "The address you open Home Assistant at, e.g. http://192.168.1.20:8123. If Countertop runs in Docker, use the IP address: names ending in .local often don't work there."},
            "embedUrl": {"label": "iPad dashboard URL (optional)", "type": "text",
                         "help": "The HTTPS dashboard on an approved Home Assistant origin. Enter the dashboard link without a token."},
            "token": {"label": "Access token", "type": "text", "secret": True,
                      "help": "In Home Assistant, open your profile (bottom left), then the Security tab, then Create token under Long-lived access tokens. Name it Countertop and paste it here. It stays on the dashboard server and is never shown again."}}},
    "recipes": {"title": "Recipes", "one": "recipe source",
        "desc": "Where the Meal ideas tile finds breakfast, lunch, dinner and dessert ideas. With nothing set up, it uses TheMealDB's free key.",
        "fields": {
            "name": {"label": "Name", "type": "text", "help": "Shown in tile settings, e.g. TheMealDB or Spoonacular"},
            "service": {"label": "Provider", "type": "choice", "choices": [MEALDB_SRC, SPOON_SRC, KOLBHUB_SRC],
                        "help": "Choose where meal ideas and approved meal plans come from."},
            "baseUrl": {"label": "Meals address", "type": "text", "secret": True, "when": {"service": KOLBHUB_SRC},
                        "help": "Use the origin configured on the Countertop server."},
            "refresh": {"label": "Refresh interval in seconds", "type": "text", "when": {"service": KOLBHUB_SRC},
                        "help": "Approved meals refresh every 60 seconds by default. Set 30 to 1800 seconds."},
            "calendar": {"label": "Show dinners on calendars", "type": "bool", "when": {"service": KOLBHUB_SRC}},
            "calendarColor": {"label": "Dinner calendar color", "type": "color", "when": {"service": KOLBHUB_SRC}},
            "key": {"label": "API key", "type": "text", "secret": True,
                    "helpBy": {KOLBHUB_SRC: "Paste the dedicated read-only integration credential."},
                    "help": "TheMealDB: leave blank to use the shared free key, or paste the key you get as a supporter on themealdb.com. Spoonacular: sign up at spoonacular.com/food-api and copy the key from your profile (the free plan has 50 points a day, enough for a tile). It stays on the dashboard server and is never shown again."}}},
    "cams": {"title": "Live cams", "one": "cam",
        "desc": "YouTube live streams (zoo, aquarium, nature cams) for the Live cam tile.",
        "fields": {
            "name": {"label": "Name", "type": "text"},
            "url": {"label": "YouTube channel or video", "type": "text", "help": "A channel like @MontereyBayAquarium, a video link, or a video ID"}}},
    "contextRules": {"title": "Dashboard modes", "one": "dashboard rule",
        "desc": "Pick which dashboard page to show at certain times, during a favorite team's game, or when Home Assistant reports a state.",
        "fields": {
            "name": {"label": "Mode name", "type": "text"},
            "page": {"label": "Dashboard page", "type": "page"},
            "trigger": {"label": "When to switch", "type": "choice", "choices": [context.SCHEDULE, context.SPORT, context.HOME]},
            "start": {"label": "Start time (24-hour)", "type": "text", "when": {"trigger": context.SCHEDULE}},
            "until": {"label": "End time (24-hour)", "type": "text", "when": {"trigger": context.SCHEDULE}},
            "days": {"label": "Days of the week", "type": "text", "help": "Leave blank for every day, or enter Mon, Tue, Wed, Thu, Fri, Sat, Sun."},
            "dateFrom": {"label": "First date (optional)", "type": "date"},
            "dateUntil": {"label": "Last date (optional)", "type": "date"},
            "priority": {"label": "Priority", "type": "text", "help": "Higher numbers win between rules of the same type. The default is 0."},
            "team": {"label": "Favorite team", "type": "source", "kind": "teams", "when": {"trigger": context.SPORT}},
            "lead": {"label": "Minutes before kickoff", "type": "text", "when": {"trigger": context.SPORT}, "help": "Starts 30 minutes before by default."},
            "haSource": {"label": "Home Assistant connection", "type": "source", "kind": "homeassistant", "when": {"trigger": context.HOME}},
            "entity": {"label": "Home Assistant entity ID", "type": "text", "secret": True, "when": {"trigger": context.HOME}},
            "state": {"label": "Entity state to match", "type": "text", "when": {"trigger": context.HOME}},
            "night": {"label": "Apply nighttime restrictions during this mode", "type": "bool"},
            "override": {"label": "Switch during a manual pause", "type": "bool"},
            "disabled": {"label": "Disable this mode", "type": "bool"}}},
    "doorbells": {"title": "Home Assistant cameras", "one": "camera",
        "desc": "Choose cameras that can open over the dashboard when a Home Assistant automation runs or someone taps a camera tile.",
        "fields": {
            "name": {"label": "Camera name", "type": "text"},
            "haSource": {"label": "Home Assistant connection", "type": "source", "kind": "homeassistant"},
            "entity": {"label": "Camera entity ID", "type": "text", "secret": True, "help": "Use the Home Assistant entity ID for a camera that serves snapshots."},
            "dingEntity": {"label": "Doorbell event entity (optional)", "type": "text", "secret": True, "help": "Use a Home Assistant event entity to show this camera when the doorbell rings."},
            "eventKey": {"label": "Automation camera key (optional)", "type": "text", "secret": True, "help": "The key sent by the Home Assistant automation. Leave blank for a manually opened camera."},
            "duration": {"label": "Display duration in seconds", "type": "text", "help": "The default is 30 seconds."},
            "cooldown": {"label": "Event cooldown in seconds", "type": "text", "help": "The default is 15 seconds."},
            "interruptCooking": {"label": "Show this camera over cooking", "type": "bool"},
            "night": {"label": "Show this camera during night mode", "type": "bool"}}},
}


def _sid():
    return uuid.uuid4().hex[:8]


def sources_seed():
    """First run on an existing install: turn the old per-tile settings and files into sources."""
    src = {k: [] for k in SOURCE_KINDS}
    f = WORK / "calendar_url.txt"
    if f.exists():
        lines = [ln.strip() for ln in f.read_text().splitlines() if ln.strip()]
        for i, u in enumerate(lines):
            src["calendars"].append({"id": _sid(), "name": "Calendar" if len(lines) == 1 else "Calendar %d" % (i + 1), "color": "", "url": u})
    rem = REM_FILE.read_text().strip() if REM_FILE.exists() else ""
    src["lists"].append({"id": "groc", "name": rem or "Grocery", "kind": "Apple Reminders" if rem else "This dashboard", "remName": rem})
    try:
        saved = (json.loads(CONFIG_FILE.read_text()).get("modules") or {})
    except Exception:
        saved = {}
    cs = (saved.get("city") or {}).get("settings") or {}
    if cs.get("team"):
        src["teams"].append({"id": "team1", "name": cs["team"], "league": cs.get("league") or "usa.1"})
    ps = (saved.get("photos") or {}).get("settings") or {}
    if ps.get("album"):
        src["albums"].append({"id": "album1", "name": "Family", "url": ps["album"]})
    st = (saved.get("stage") or {}).get("settings") or {}
    for c in st.get("camList") or []:
        src["cams"].append({"id": _sid(), "name": c.lstrip("@"), "url": c})
    return src


def sources_load():
    with SOURCES_LOCK:
        try:
            d = json.loads(SOURCES_FILE.read_text())
            if isinstance(d, dict):
                for k in SOURCE_KINDS:
                    d.setdefault(k, [])
                return d
        except FileNotFoundError:
            pass
        except Exception:
            return {k: [] for k in SOURCE_KINDS}
    d = sources_seed()
    sources_write(d)
    return d


def sources_write(d):
    with SOURCES_LOCK:
        SOURCES_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = SOURCES_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=1, ensure_ascii=False))
        tmp.chmod(0o600)
        tmp.replace(SOURCES_FILE)


def trusted_ha_embed(value):
    def origin(raw):
        try:
            u = urlsplit(raw)
            if u.scheme != "https" or not u.hostname or u.username is not None or u.password is not None:
                return ""
            port = u.port
            return "https://" + u.hostname.lower() + (f":{port}" if port and port != 443 else "")
        except ValueError:
            return ""
    value = (value or "").strip()
    if not value or re.search(r"[\s\\?#]", value):
        return ""
    allowed = {origin(raw.strip()) for raw in os.environ.get("COUNTERTOP_TRUSTED_HA_EMBED_ORIGINS", "").split(",")}
    checked = origin(value)
    return value if checked and checked in allowed else ""


def sources_public(display=False):
    out = {}
    for k, items in sources_load().items():
        if k not in SOURCE_KINDS:
            continue
        if display:
            fields = ("id", "name", "color", "kind", "daily", "service", "calendar", "calendarColor", "hideCalendar", "disabled")
            out[k] = [{f: v for f, v in it.items() if f in fields} for it in items]
            if k == "homeassistant":
                for private, visible in zip(items, out[k]):
                    value = trusted_ha_embed(private.get("embedUrl"))
                    if value:
                        visible["embedUrl"] = value
            continue
        sec = [f for f, v in SOURCE_KINDS[k]["fields"].items() if v.get("secret")]
        out[k] = [dict({f: v for f, v in it.items() if f not in sec}, **{f + "Set": bool(it.get(f)) for f in sec}) for it in items]
    return out


def sources_apply(body):
    kind, op, item = body.get("kind"), body.get("op"), body.get("item") or {}
    if kind not in SOURCE_KINDS or op not in ("add", "update", "delete"):
        raise ValueError("expected {kind, op: add|update|delete, item}")
    fields = SOURCE_KINDS[kind]["fields"]
    clean = {}
    for f, F in fields.items():
        if f not in item or item[f] is None:
            continue
        clean[f] = bool(item[f]) if F.get("type") == "bool" else str(item[f])[:2000]
    for f, v in list(clean.items()):
        ch = fields[f].get("choices")
        if ch and v not in [c[0] if isinstance(c, list) else c for c in ch]:
            del clean[f]
    d = sources_load()
    L = d[kind]
    old = next((x for x in L if x.get("id") == item.get("id")), {})
    if kind == "homeassistant" and clean.get("embedUrl"):
        clean["embedUrl"] = trusted_ha_embed(clean["embedUrl"])
        if not clean["embedUrl"]:
            raise ValueError("Use a token-free HTTPS dashboard URL on an approved Home Assistant origin.")
    if kind == "teams" and op != "delete":
        league = clean.get("league") or old.get("league") or ""
        team_id = clean.get("teamId", old.get("teamId", ""))
        if (team_id and (not team_id.isascii() or not team_id.isdigit() or len(team_id) > 12)) or ("/" in league and not team_id):
            raise ValueError("Choose a team from the ESPN team search first.")
    if kind == "contextRules" and op != "delete":
        from server.config import config_load
        if op == "add" and len(L) >= 50:
            raise ValueError("The dashboard can have up to 50 rules.")
        candidate = dict(old, **{k: v for k, v in clean.items() if v != "" or not fields[k].get("secret")})
        context.validate(candidate, d, config_load())
    if kind == "doorbells" and op != "delete":
        candidate = dict(old, **{k: v for k, v in clean.items() if v != "" or not fields[k].get("secret")})
        if not re.fullmatch(r"camera\.[a-z0-9_]+", candidate.get("entity") or ""):
            raise ValueError("Choose a Home Assistant camera entity.")
        if candidate.get("dingEntity") and not re.fullmatch(r"event\.[a-z0-9_]+", candidate["dingEntity"]):
            raise ValueError("Choose a Home Assistant event entity for the doorbell.")
        if candidate.get("haSource") not in {s["id"] for s in d.get("homeassistant", [])}:
            raise ValueError("Choose a Home Assistant connection.")
        event_key = candidate.get("eventKey") or ""
        if event_key and (not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", event_key) or
                          any(s.get("eventKey") == event_key and s.get("id") != item.get("id") for s in L)):
            raise ValueError("Enter a unique automation camera key using letters, numbers, dashes or underscores.")
        context._integer(candidate.get("duration"), 30, 5, 300)
        context._integer(candidate.get("cooldown"), 15, 0, 600)
    provider_changed = kind == "recipes" and "service" in clean and clean["service"] != old.get("service")
    if kind == "recipes" and op != "delete" and (clean.get("service") or old.get("service")) == KOLBHUB_SRC:
        clean["baseUrl"] = trusted_origin(clean.get("baseUrl") or old.get("baseUrl"))
        if not (clean.get("key") or (not provider_changed and old.get("key"))):
            raise ValueError("Paste the dedicated read-only Meals credential first.")
        seconds = clean.get("refresh", "")
        if seconds and (not seconds.isascii() or not seconds.isdigit() or not 30 <= int(seconds) <= 1800):
            raise ValueError("Choose a refresh interval between 30 and 1800 seconds.")
    if op == "add":
        L.append(dict({"id": _sid()}, **clean))
    else:
        cur = next((x for x in L if x.get("id") == item.get("id")), None)
        if not cur:
            raise ValueError("no such %s" % SOURCE_KINDS[kind]["one"])
        if op == "delete":
            L.remove(cur)
        else:
            if provider_changed:
                for field in ("key", "baseUrl"):
                    cur.pop(field, None)
            for f, v in clean.items():
                if fields[f].get("secret") and not v:
                    continue           # blank = keep the link already saved
                cur[f] = v
    if kind == "lists":
        for x in L:
            if x.get("kind") == PUSHED and not (x.get("pushKey") or "").strip():
                x["pushKey"] = uuid.uuid4().hex[:16]
    sources_write(d)
    ICS_CACHE.clear()
    URL_LISTS.clear()
    HA_CACHE.clear()
    MEAL_CACHE.clear()
    PHOTO_CACHES.clear()
    return sources_public()


# names used only inside functions: imported last, so these modules can use each other
from server.config import CONFIG_FILE  # noqa: E402
from server.core import ICS_CACHE  # noqa: E402
from server.feeds.meals import MEAL_CACHE  # noqa: E402
from server.feeds.photos import PHOTO_CACHES  # noqa: E402
from server.homeassistant import HA_CACHE  # noqa: E402
from server.lists import REM_FILE, URL_LISTS  # noqa: E402
