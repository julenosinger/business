"""Exercise the published assets or a local build in isolated browser profiles. Only static assets may leave the profile."""
import argparse
import hashlib
import json
import os
import re
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

args = argparse.ArgumentParser()
args.add_argument("backup", type=Path)
args.add_argument("--preview", default="")
options = args.parse_args()
raw = options.backup.read_bytes()
assert hashlib.sha256(raw).hexdigest() == "d64c953a1456bbcd3652bf44a5a22917574fb9c31d1d5358eca3827b933374d2"
snapshot = json.loads(raw)
dist = Path(__file__).resolve().parents[1] / "dist"
assets = {"/" + p.relative_to(dist).as_posix() for p in dist.rglob("*") if p.is_file()}
cache = {}
with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=dist)) as server, sync_playwright() as driver:
    Thread(target=server.serve_forever, daemon=True).start()
    origin = options.preview.rstrip("/") or "http://127.0.0.1:" + str(server.server_port)
    browser = driver.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
    for width in (1366, 390):
        page = browser.new_page(viewport={"width": width, "height": 900}, locale="en-US", timezone_id="America/Sao_Paulo")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        def route_static(route):
            req = route.request
            parsed = urlsplit(req.url)
            path = parsed.path
            if req.method != "GET" or not req.url.startswith(origin + "/") or (not req.is_navigation_request() and path != "/" and path not in assets):
                return route.abort()
            if req.is_navigation_request():
                path = "/"
            if not options.preview:
                if path == "/":
                    return route.fulfill(content_type="text/html", body=(dist / "index.html").read_bytes())
                return route.continue_()
            if path not in cache:
                with urlopen(Request(origin + path, headers={"User-Agent": "Mozilla/5.0"}), timeout=25) as response:
                    body = response.read()
                    if path.startswith("/assets/") and path.endswith((".js", ".css")):
                        assert hashlib.sha256(body).digest() == hashlib.sha256((dist / path[1:]).read_bytes()).digest(), path
                    cache[path] = (response.headers.get("Content-Type", ""), body)
            kind, body = cache[path]
            return route.fulfill(content_type=kind, body=body)
        page.route("**/*", route_static)
        page.clock.set_fixed_time(datetime.fromisoformat(snapshot["exportedAt"].replace("Z", "+00:00")))
        page.goto(origin)
        page.evaluate("(d)=>localStorage.setItem('gbos:v1', JSON.stringify(d))", snapshot["data"])
        page.reload()
        if width == 390:
            page.get_by_role("button", name="Open menu").click()
        page.locator("[data-nav-item]:visible").filter(has_text=re.compile("^Treasury")).first.click()
        for days in (7, 30, 90):
            page.get_by_role("button", name=str(days)+"d", exact=True).click()
            main = page.locator("main")
            assert re.search(r"Received\s+0\.600421\s+Sent\s+0\.30\s+Operations\s+3", main.inner_text(),re.I)
            assert re.search(r"Activity \("+str(days)+r" days\)\s+3", main.inner_text(),re.I)
            assert "Net principal · 0.300421" in main.inner_text()
        assert sum(node.is_visible() for node in page.get_by_text("Linked withdrawal · review beneficiary", exact=True).all()) == 2
        page.get_by_text("Commercial receipt", exact=True).first.wait_for(state="attached")
        page.get_by_role("button", name=re.compile("Use (light|dark) theme")).click()
        page.get_by_role("button", name="pt", exact=True).click()
        page.reload()
        page.get_by_text("Movimentação de USDC", exact=True).wait_for()
        assert re.search(r"Recebido\s+0,600421.*Enviado\s+0,30.*Operações\s+3", page.locator("main").inner_text(), re.S | re.I)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        restored = page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
        for key in ("treasuryOps", "requests", "accounts", "products", "moves", "entries", "receipts", "shipments"):
            assert restored[key] == snapshot["data"][key], key
        assert restored["ledger"]["journal"] == snapshot["data"]["ledger"]["journal"]
        assert not errors, errors
        print(width, "px: Gateway principal, three events, 7/30/90 days, PT/EN, theme, refresh and eight immutable entries passed", flush=True)
        page.close()
    browser.close()
