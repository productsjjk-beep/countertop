"""Separate Controls and display sessions for an explicitly secured installation."""
import hashlib
import hmac
import os
import threading
import time
from collections import OrderedDict
from http.cookies import CookieError, SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


COOKIE = "countertop_session"
ADMIN = "admin"
DISPLAY = "display"
TTL = {ADMIN: 12 * 3600, DISPLAY: 90 * 86400}
ENTRY = {ADMIN: "/control", DISPLAY: "/dash"}
PIN_DIGITS = {ADMIN: 8, DISPLAY: 6}
ATTEMPT_WINDOW = 300
CLIENT_ATTEMPTS = 5
ROLE_ATTEMPTS = 24
DISPLAY_GET = frozenset({
    "/", "/index.html", "/dash", "/dash/content", "/dashboard", "/ipad", "/config", "/events", "/version",
    "/team", "/photos", "/tiles.js", "/radar", "/space", "/iss", "/planes", "/tile-fetch", "/meals",
    "/cams", "/sales", "/reopen", "/snapshot/want", "/ha/states", "/tile-data", "/lists", "/notes",
    "/list", "/keep.js", "/media.mp3", "/favicon.ico", "/meal-plan", "/meal-recipe",
    "/camera/active", "/camera/image", "/context/status",
})
DISPLAY_GET_PREFIX = ("/photos/immich/", "/photos/item/", "/tile-frame/", "/wallpaper/", "/lang/", "/fonts/", "/starters/")
DISPLAY_POST = frozenset({"/report", "/sandbox/beat", "/snapshot", "/notes", "/context/report", "/camera/open", "/camera/dismiss"})
DISPLAY_POST_PREFIX = ("/tile-data/", "/tile-act/")


def _on(name):
    return os.environ.get(name, "").lower() in ("1", "true", "yes")


def from_environment():
    """Fail closed when access is requested but the deployment lacks credentials."""
    admin_path = os.environ.get("COUNTERTOP_ADMIN_CODE_FILE")
    display_path = os.environ.get("COUNTERTOP_DISPLAY_CODE_FILE")
    if not (admin_path or display_path or _on("COUNTERTOP_REQUIRE_ACCESS")):
        return None
    if not (admin_path and display_path):
        raise RuntimeError("Controls and display code files are required")
    codes = {ADMIN: Path(admin_path).read_bytes().strip(), DISPLAY: Path(display_path).read_bytes().strip()}
    filename = os.environ.get("COUNTERTOP_SESSION_KEY_FILE")
    session_key = None
    if filename:
        try:
            session_key = bytes.fromhex(Path(filename).read_text(encoding="ascii").strip())
            if len(session_key) != 32:
                raise ValueError("incorrect length")
        except FileNotFoundError:
            pass  # Existing installations with long codes may still use those codes.
        except ValueError:
            raise RuntimeError("The session key file must contain 32 random bytes in hexadecimal") from None
    return Access(codes, secure=_on("COUNTERTOP_SECURE_COOKIES"), session_key=session_key)


class Access:
    def __init__(self, codes, secure=False, session_key=None):
        if codes[ADMIN] == codes[DISPLAY]:
            raise RuntimeError("Controls and display codes must be different")
        self.pins = {role: PIN_DIGITS[role] for role, code in codes.items() if len(code) == PIN_DIGITS[role] and code.isdigit()}
        if any(role not in self.pins and not 24 <= len(code) <= 256 for role, code in codes.items()):
            raise RuntimeError("Use a six-digit display PIN, an eight-digit Controls PIN, or access codes of at least 24 characters")
        if self.pins and (session_key is None or len(session_key) < 32):
            raise RuntimeError("PIN sign-in requires a separate session key file")
        self.codes = codes
        self.signing_keys = {
            role: hmac.new(session_key, b"countertop-code:" + role.encode("ascii") + b":" + code, hashlib.sha256).digest()
            if session_key else code for role, code in codes.items()
        }
        self.secure = secure
        self.attempts = OrderedDict()
        self.role_attempts = {}
        self.lock = threading.Lock()

    def _signature(self, payload, role):
        return hmac.new(self.signing_keys[role], ("countertop-session:" + payload).encode("ascii"), hashlib.sha256).hexdigest()

    def _cookie(self, value, age):
        return f"{COOKIE}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}" + ("; Secure" if self.secure else "")

    def session(self, header):
        try:
            cookie = SimpleCookie(header or "").get(COOKIE)
            if not cookie:
                return None
            role, due, signature = cookie.value.split(".")
            if role not in TTL or not 0 < int(due) - time.time() <= TTL[role]:
                return None
            return role if hmac.compare_digest(signature, self._signature(f"{role}.{due}", role)) else None
        except (CookieError, ValueError, TypeError):
            return None

    @staticmethod
    def same_origin(headers):
        origin = headers.get("Origin")
        if not origin:
            return headers.get("Sec-Fetch-Site") not in ("cross-site", "same-site")
        try:
            url = urlsplit(origin)
            return url.scheme in ("http", "https") and url.netloc.lower() == headers.get("Host", "").lower()
        except ValueError:
            return False

    @staticmethod
    def can_display(method, path, query):
        if method == "GET":
            if path == "/events" and "url" in query:
                return False
            if path == "/config" and ("trial" in query or "draft" in query):
                return False
            return path in DISPLAY_GET or path.startswith(DISPLAY_GET_PREFIX)
        return path in DISPLAY_POST or path.startswith(DISPLAY_POST_PREFIX)

    def _login_page(self, handler, role, error="", status=200, ipad=False):
        title = "Countertop Controls" if role == ADMIN else "Connect this display"
        action = "ipad" if ipad else role
        metadata = ('<link rel="manifest" href="/ipad.webmanifest"><link rel="apple-touch-icon" href="/ipad-icon.png">'
                    '<meta name="apple-mobile-web-app-capable" content="yes">'
                    '<meta name="apple-mobile-web-app-title" content="KolbHub Countertop">') if ipad else ""
        digits = self.pins.get(role)
        if digits:
            field = f'<input id="code" name="code" type="password" inputmode="numeric" pattern="[0-9]{{{digits}}}" maxlength="{digits}" aria-describedby="pin-help" required>'
            help_text = f'<p id="pin-help">Enter your {digits}-digit code.</p>'
            buttons = "".join(f'<button type="button" data-key="{n}">{n}</button>' for n in range(1, 10))
            pad = ('<div id="keypad" class="keypad" role="group" aria-label="Number pad">' + buttons +
                   '<button type="button" data-key="clear">Clear</button><button type="button" data-key="0">0</button>'
                   '<button type="button" data-key="back" aria-label="Delete last digit">&#9003;</button></div>')
            script = ('<script>document.getElementById("keypad").addEventListener("click",function(event){'
                      'var key=event.target.getAttribute("data-key"),field=document.getElementById("code");'
                      'if(key==="clear")field.value="";else if(key==="back")field.value=field.value.slice(0,-1);'
                      'else if(key!==null&&field.value.length<field.maxLength)field.value+=key;});</script>')
        else:
            field = ('<input name="code" type="password" autocomplete="current-password" '
                     'autocapitalize="none" maxlength="256" required autofocus>')
            help_text = pad = script = ""
        html = (f'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" '
                f'content="width=device-width,initial-scale=1,viewport-fit=cover">{metadata}<title>{title}</title><style>'
                'body{font:1.1rem system-ui,sans-serif;background:#14232c;color:#f4f7f8;margin:0;padding:24px}'
                'main{max-width:28rem;margin:5vh auto}input,button{box-sizing:border-box;font:inherit;'
                'display:block;width:100%;padding:.8rem;margin:.5rem 0 1rem;border-radius:.4rem}'
                '.keypad{display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem}'
                '.keypad button{margin:0;padding:.5rem;min-height:3rem;cursor:pointer}'
                '#code{letter-spacing:.35em;font-size:1.4rem}'
                'label{display:block}a{color:#abe0ee}</style><main>'
                f'<h1>{title}</h1>{help_text}<p role="status">{error}</p><form method="post" action="/access/{action}">'
                f'<label>Access code{field}</label>{pad}<button>Continue</button></form>'
                f'<a href="/access/display">Display</a> · <a href="/access/admin">Controls</a></main>{script}</html>')
        handler._send(status, html.encode(), "text/html; charset=utf-8", {"X-Frame-Options": "DENY"})

    def _check_code(self, client, role, code):
        now = time.monotonic()
        key = (client, role)
        with self.lock:
            until, count = self.attempts.get(key, (0, 0))
            role_until, role_count = self.role_attempts.get(role, (0, 0))
            if now >= until:
                until, count = now + ATTEMPT_WINDOW, 0
            if now >= role_until:
                role_until, role_count = now + ATTEMPT_WINDOW, 0
            if count >= CLIENT_ATTEMPTS or role_count >= ROLE_ATTEMPTS:
                return 429
            if hmac.compare_digest(code, self.codes[role]):
                self.attempts.pop(key, None)
                return 303
            self.attempts[key] = (until, count + 1)
            self.attempts.move_to_end(key)
            if len(self.attempts) > 512:
                self.attempts.popitem(last=False)
            self.role_attempts[role] = (role_until, role_count + 1)
            return 401

    def login(self, handler, role, ipad=False):
        if not self.same_origin(handler.headers):
            return handler._send(403)
        try:
            size = int(handler.headers.get("Content-Length", "0"))
        except ValueError:
            size = 0
        if not 0 < size <= 2048 or handler.headers.get_content_type() != "application/x-www-form-urlencoded":
            return handler._send(400)
        try:
            form = parse_qs(handler.rfile.read(size).decode("utf-8", "replace"), max_num_fields=8)
        except ValueError:
            return handler._send(400)
        result = self._check_code(handler.client_address[0], role, form.get("code", [""])[0].encode())
        if result == 429:
            return self._login_page(handler, role, "Too many tries. Try again in a few minutes.", 429, ipad)
        if result == 401:
            return self._login_page(handler, role, "Check the access code and try again.", 401, ipad)
        payload = f"{role}.{int(time.time()) + TTL[role]}"
        cookie = self._cookie(f"{payload}.{self._signature(payload, role)}", TTL[role])
        return handler._send(303, extra={"Location": "/ipad" if ipad else ENTRY[role], "Set-Cookie": cookie})

    def check(self, handler, path, query):
        """Return the allowed role, or complete the request with an access response."""
        method = handler.command
        if path in ("/access/admin", "/access/display", "/access/ipad"):
            ipad = path == "/access/ipad"
            role = ADMIN if path == "/access/admin" else DISPLAY
            if method == "POST":
                self.login(handler, role, ipad=ipad)
            else:
                self._login_page(handler, role, ipad=ipad)
            return None
        if method == "POST" and not self.same_origin(handler.headers):
            handler._send(403, b"Forbidden")
            return None
        if path == "/access/logout" and method == "POST":
            handler._send(303, extra={"Location": "/access/display", "Set-Cookie": self._cookie("", 0)})
            return None
        role = self.session(handler.headers.get("Cookie"))
        if role == ADMIN or (role == DISPLAY and self.can_display(method, path, query)):
            return role
        if method == "GET" and path in ("/", "/index.html", "/dash", "/ipad", "/control", "/list"):
            entry = {"/ipad": "ipad", "/control": ADMIN}.get(path, DISPLAY)
            handler._send(303, extra={"Location": "/access/" + entry})
        else:
            handler._send(403 if role else 401, b"Access required")
        return None
