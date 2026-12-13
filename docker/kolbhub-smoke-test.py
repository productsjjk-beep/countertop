"""Check the secured image on a temporary local port and data directory."""
import json
import os
import secrets
import subprocess
import sys
import time
from http.cookiejar import CookieJar
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def request(opener, base, path, body=None, expected=200, headers=None):
    try:
        response = opener.open(Request(base + path, data=body, headers=headers or {}), timeout=5)
    except HTTPError as exc:
        if exc.code != expected:
            raise
        exc.close()
        return b""
    with response:
        assert response.status == expected, (path, response.status, expected)
        return response.read()


def launch(image, root):
    return docker("run", "--detach", "--user", f"{os.getuid()}:{os.getgid()}", "--publish", "127.0.0.1::8090",
                  "--env", "COUNTERTOP_ADMIN_CODE_FILE=/run/countertop/admin-code",
                  "--env", "COUNTERTOP_DISPLAY_CODE_FILE=/run/countertop/display-code",
                  "--env", "COUNTERTOP_SESSION_KEY_FILE=/run/countertop/session-key",
                  "--env", "COUNTERTOP_CAMERA_EVENT_TOKEN_FILE=/run/countertop/camera-event-token",
                  "--mount", f"type=bind,source={root / 'data'},target=/app/work",
                  "--mount", f"type=bind,source={root / 'access'},target=/run/countertop,readonly",
                  "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
                  "--tmpfs", "/tmp:size=32m,noexec,nosuid,nodev", image)


def wait(container):
    base = "http://" + docker("port", container, "8090/tcp")
    end = time.monotonic() + 30
    while True:
        try:
            assert json.loads(request(build_opener(), base, "/healthz"))["ok"] is True
            return base
        except (URLError, ConnectionError):
            if time.monotonic() >= end:
                raise
            time.sleep(0.2)


def login(browser, base, role, code):
    endpoint = "/access/" + role
    request(browser, base, endpoint, urlencode({"code": code}).encode(),
            headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": base})


def smoke(image):
    codes = {"admin-code": f"{secrets.randbelow(10 ** 8):08d}", "display-code": f"{secrets.randbelow(10 ** 6):06d}",
             "session-key": secrets.token_hex(32), "camera-event-token": secrets.token_urlsafe(24)}
    with TemporaryDirectory() as directory:
        root = Path(directory)
        (root / "data").mkdir()
        (root / "access").mkdir(mode=0o700)
        for name, code in codes.items():
            target = root / "access" / name
            target.write_text(code)
            target.chmod(0o600)
        anonymous = build_opener()
        admin = build_opener(HTTPCookieProcessor(CookieJar()))
        display = build_opener(HTTPCookieProcessor(CookieJar()))
        container = launch(image, root)
        try:
            base = wait(container)
            request(anonymous, base, "/config", expected=401)
            manifest = json.loads(request(anonymous, base, "/ipad.webmanifest"))
            assert manifest["start_url"] == "/ipad" and manifest["display"] == "standalone"
            assert request(anonymous, base, "/ipad-icon.png").startswith(b"\x89PNG")
            assert b'/access/ipad' in request(anonymous, base, "/ipad")
            for role, length in (("display", 6), ("admin", 8)):
                page = request(anonymous, base, "/access/" + role)
                assert b'id="keypad"' in page and f'maxlength="{length}"'.encode() in page
                assert codes[role + "-code"].encode() not in page
            login(admin, base, "admin", codes["admin-code"])
            login(display, base, "display", codes["display-code"])
            config = json.loads(request(display, base, "/config"))
            assert config["displayOnly"] is True
            assert len([p for p in config["modules"]["pages"]["settings"]["items"] if p.get("profile") == "ipad"]) == 6
            assert b'/ipad.webmanifest' in request(display, base, "/ipad")
            assert len(request(display, base, "/dash/content")) > 1_000
            request(display, base, "/sources", expected=403)
            request(display, base, "/diagnostics", expected=403)
            request(display, base, "/config", b"{}", expected=403)
            request(admin, base, "/config", b"{}", expected=403, headers={"Origin": "https://unrelated.example"})
            request(anonymous, base, "/camera/event", b'{"key":"fixture"}', expected=401,
                    headers={"Content-Type": "application/json"})
            status = json.loads(request(admin, base, "/status"))
            assert status["server"]["tz"] == "MST", status["server"]["tz"]
            added = {"kind": "calendars", "op": "add", "item": {"name": "Fixture", "url": "https://example.invalid/calendar"}}
            result = request(admin, base, "/sources", json.dumps(added).encode(),
                             headers={"Content-Type": "application/json", "Origin": base})
            assert b"example.invalid" not in result
            assert (root / "data" / "sources.json").is_file()
        finally:
            docker("rm", "-f", container)
        container = launch(image, root)
        try:
            base = wait(container)
            assert b'"Fixture"' in request(admin, base, "/sources")
            assert b"example.invalid" not in request(display, base, "/config")
        finally:
            docker("rm", "-f", container)
    print(f"{image} passed restricted access, credential redaction, timezone, and restart persistence checks")


if __name__ == "__main__":
    smoke(sys.argv[1])
