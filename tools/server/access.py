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
DISPLAY_GET = frozenset({
    "/", "/index.html", "/dash", "/dash/content", "/dashboard", "/config", "/events", "/version",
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
    if codes[ADMIN] == codes[DISPLAY] or any(not 24 <= len(code) <= 256 for code in codes.values()):
        raise RuntimeError("Controls and display codes must be different and at least 24 characters")
    return Access(codes, _on("COUNTERTOP_SECURE_COOKIES"))


class Access:
    def __init__(self, codes, secure=False):
        self.codes = codes
        self.secure = secure
        self.attempts = OrderedDict()
        self.lock = threading.Lock()

    def _signature(self, payload, role):
        return hmac.new(self.codes[role], ("countertop-session:" + payload).encode("ascii"), hashlib.sha256).hexdigest()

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

    def _login_page(self, handler, role, error="", status=200):
        title = "Countertop Controls" if role == ADMIN else "Connect this display"
        html = (f'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" '
                f'content="width=device-width,initial-scale=1"><title>{title}</title><style>'
                'body{font:1.1rem system-ui,sans-serif;background:#14232c;color:#f4f7f8;margin:0;padding:24px}'
                'main{max-width:28rem;margin:12vh auto}input,button{box-sizing:border-box;font:inherit;'
                'display:block;width:100%;padding:.8rem;margin:.5rem 0 1rem;border-radius:.4rem}'
                'label{display:block}a{color:#abe0ee}</style><main>'
                f'<h1>{title}</h1><p role="status">{error}</p><form method="post" action="/access/{role}">'
                '<label>Access code<input name="code" type="password" autocomplete="current-password" '
                'autocapitalize="none" maxlength="256" required autofocus></label><button>Continue</button></form>'
                '<a href="/access/display">Display</a> · <a href="/access/admin">Controls</a></main></html>')
        handler._send(status, html.encode(), "text/html; charset=utf-8", {"X-Frame-Options": "DENY"})

    def login(self, handler, role):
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
        code = form.get("code", [""])[0].encode()
        now = time.time()
        ip = handler.client_address[0]
        with self.lock:
            until, count = self.attempts.get(ip, (now + 60, 0))
            if now > until:
                until, count = now + 60, 0
            if count >= 20:
                return handler._send(429, b"Try again in one minute")
            if not hmac.compare_digest(code, self.codes[role]):
                self.attempts[ip] = (until, count + 1)
                self.attempts.move_to_end(ip)
                if len(self.attempts) > 512:
                    self.attempts.popitem(last=False)
                accepted = False
            else:
                self.attempts.pop(ip, None)
                accepted = True
        if not accepted:
            return self._login_page(handler, role, "Check the access code and try again.", 401)
        payload = f"{role}.{int(now) + TTL[role]}"
        cookie = self._cookie(f"{payload}.{self._signature(payload, role)}", TTL[role])
        return handler._send(303, extra={"Location": ENTRY[role], "Set-Cookie": cookie})

    def check(self, handler, path, query):
        """Return the allowed role, or complete the request with an access response."""
        method = handler.command
        if path in ("/access/admin", "/access/display"):
            role = path.rsplit("/", 1)[1]
            if method == "POST":
                self.login(handler, role)
            else:
                self._login_page(handler, role)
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
        if method == "GET" and path in ("/", "/index.html", "/dash", "/control", "/list"):
            handler._send(303, extra={"Location": "/access/" + (ADMIN if path == "/control" else DISPLAY)})
        else:
            handler._send(403 if role else 401, b"Access required")
        return None
