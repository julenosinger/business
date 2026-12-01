"""Exercise the shipped UI with a private backup held in a disposable browser profile."""
import argparse
import hashlib
import json
import mimetypes
import os
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("backup", type=Path)
parser.add_argument("comparison", type=Path, help="JSON output from check-opening-backup.ts")
parser.add_argument("unit_cost")
parser.add_argument("currency")
parser.add_argument("--origin", default="http://localhost:5199")
opts = parser.parse_args()
snapshot = json.loads(opts.backup.read_bytes())
expected = json.loads(opts.comparison.read_bytes())
dist = Path(__file__).resolve().parents[1] / "dist"
origin = opts.origin.rstrip("/")
files = {"/" + f.relative_to(dist).as_posix(): f for f in dist.rglob("*") if f.is_file()}
cache = {}
def serve_assets(route):
    request = route.request
    path = urlsplit(request.url).path
    if request.method != "GET" or not request.url.startswith(origin + "/"):
        return route.abort()
    key = "/index.html" if request.is_navigation_request() and not Path(path).suffix and not path.startswith("/api/") else path
    if key not in files:
        return route.abort()
    if key not in cache:
        content = files[key].read_bytes()
        if origin.startswith("https://"):
            with urlopen(Request(origin + ("/" if key == "/index.html" else key), headers={"User-Agent":"Mozilla/5.0"}), timeout=30) as response:
                shipped = response.read()
            assert hashlib.sha256(shipped).digest() == hashlib.sha256(content).digest(), "Published asset mismatch: " + key
            content = shipped
        cache[key] = content
    return route.fulfill(body=cache[key], content_type=mimetypes.guess_type(key)[0] or "application/octet-stream")

with sync_playwright() as driver:
    browser = driver.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    for width in (1366, 390):
        context = browser.new_context(viewport={"width":width, "height":900}, locale="en-US",
                                      timezone_id="America/Sao_Paulo", service_workers="block")
        context.route("**/*",serve_assets)
        page=context.new_page()
        page.set_default_timeout(9000)
        page.set_default_navigation_timeout(120000)
        errors=[]
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog",lambda dialog:dialog.accept())
        page.clock.set_fixed_time(datetime.fromisoformat(snapshot["exportedAt"].replace("Z","+00:00")))
        def nav(label):
            if width < 600:
                page.get_by_role("button",name="Open menu").click()
            page.locator("[data-nav-item]:visible").filter(has_text=re.compile("^"+label)).first.click()
        page.goto(origin)
        nav("Settings")
        page.locator("input[type=file]").set_input_files(str(opts.backup.resolve()))
        page.wait_for_function("n => JSON.parse(localStorage.getItem('gbos:v1')).ledger.journal.length===n",
                               arg=expected["before"]["journals"])
        page.reload()
        imported=page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
        assert imported["ledger"]["journal"]==snapshot["data"]["ledger"]["journal"]
        nav("Dashboard")
        page.get_by_text("Reconcile cash book, Gateway and ledger",exact=True).click()
        projection=page.locator("details[open]").inner_text()
        for field in ("gatewayNet","gatewayFees","identifiers"):
            amount=int(expected["before"][field])/1000000
            assert f"{amount:.6f}".rstrip("0").rstrip(".") in projection,field
        for label in ["Sales and POS","Purchases","Products and inventory","Global Logistics","Treasury","Accounting"]:
            nav(label)
            assert len(page.locator("main").inner_text())>20,label
        page.get_by_text("Reconciliation",exact=True).first.click()
        block=page.get_by_text("Opening stock without a posting",exact=True).locator("..")
        assert block.locator("input").first.input_value()==""
        block.locator("input").first.fill(opts.unit_cost)
        block.locator("select").select_option(opts.currency)
        block.locator("input").last.fill("Offline regression opening schedule")
        block.get_by_role("button",name="Authorize documented opening").click()
        page.wait_for_function("n => JSON.parse(localStorage.getItem('gbos:v1')).ledger.journal.length===n",
                               arg=expected["after"]["journals"])
        page.reload()
        state=page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
        assert state["ledger"]["journal"][:-1]==snapshot["data"]["ledger"]["journal"]
        for record in ["moves","products","entries","accounts","receipts","shipments","treasuryOps","requests"]:
            assert state[record]==imported[record],record
        page.get_by_text("Reconciliation",exact=True).first.click()
        assert page.get_by_text("Opening stock without a posting",exact=True).count()==0
        theme=page.locator("html").get_attribute("data-theme")
        page.get_by_role("button",name=re.compile("Use (light|dark) theme")).click()
        assert page.locator("html").get_attribute("data-theme")!=theme
        page.get_by_role("button",name="pt",exact=True).click()
        page.reload()
        page.get_by_text("Razão Geral",exact=True).first.wait_for()
        page.evaluate("document.fonts.ready")
        page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), width
        assert not errors,errors
        context.close()
        print(f"{width}px passed: import, modules, verified cash projection, opening authorization, refresh, PT/EN and theme")
    browser.close()
print(f"Verified {len(cache)} static files; private records stayed in disposable profiles.")
