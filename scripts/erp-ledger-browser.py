"""Smoke test the production bundle using Python Playwright and local Chromium."""
import os
import json
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright


class AppHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if not Path(urlparse(self.path).path).suffix:
            self.path = "/index.html"
        return super().do_GET()

    def log_message(self, *args):
        pass


def check_viewport(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, locale="en-US")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort())
    page.goto(origin)
    page.get_by_role("button", name="Connect wallet").first.wait_for()
    modules = ["Sales and POS", "Purchases", "Products and inventory", "Global Logistics", "Treasury", "Accounting"]
    for name in modules:
        if width < 600:
            page.get_by_role("button", name="Open menu").click()
        page.locator("[data-nav-item]:visible").filter(has_text=re.compile("^" + name)).first.click()
        assert page.locator("main").inner_text().strip(), name
    page.get_by_text("Reconciliation", exact=True).first.click()
    page.get_by_role("group", name="Reconciliation summary").wait_for()
    page.reload()
    page.get_by_text("General Ledger", exact=True).first.wait_for()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    theme = page.locator("html").get_attribute("data-theme")
    page.get_by_role("button", name=re.compile("Use (light|dark) theme")).click()
    assert page.locator("html").get_attribute("data-theme") != theme
    page.get_by_role("button", name="pt", exact=True).click()
    page.get_by_text("Razão Geral", exact=True).first.wait_for()
    page.reload()
    page.get_by_text("Razão Geral", exact=True).first.wait_for()
    assert not errors, errors
    page.close()
    print(f"{width}px: six modules, reconciliation, refresh, theme and PT/EN passed")


def check_historical_copy(browser, origin, backup_path):
    # A fresh, disposable origin in this context holds the regression copy. External calls are blocked.
    data = json.loads(Path(backup_path).read_text())["data"]
    context = browser.new_context(locale="en-US", timezone_id="America/Sao_Paulo")
    page = context.new_page()
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    page.on("dialog", lambda dialog: dialog.accept())
    page.locator("[data-nav-item]:visible").filter(has_text=re.compile("^Settings")).first.click()
    page.locator("input[type=file]").set_input_files(str(Path(backup_path).resolve()))
    page.wait_for_function("JSON.parse(localStorage.getItem('gbos:v1')).shipments.some(s => s.id === 'SHP-0001')")
    page.reload()
    page.locator("[data-nav-item]:visible").filter(has_text=re.compile("^Accounting")).first.click()
    page.get_by_text("Reconciliation", exact=True).first.click()
    page.get_by_text("Opening stock without a posting", exact=True).wait_for()
    block = page.get_by_text("Opening stock without a posting", exact=True).locator("..")
    assert block.locator("input").first.input_value() == ""
    block.locator("input").first.fill("0.10")
    block.locator("select").select_option("USDC")
    block.locator("input").last.fill("Regression-only documented opening balance")
    block.get_by_role("button", name="Authorize documented opening").click()
    # Exercise the actual discrepancy row concurrently from two pages sharing this disposable origin.
    peer = page.context.new_page()
    peer.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    peer.goto(origin)
    peer.locator("[data-nav-item]:visible").filter(has_text=re.compile("^Accounting")).first.click()
    for tab in [page, peer]:
        tab.get_by_text("Reconciliation", exact=True).first.click()
        tab.get_by_role("button", name="Synchronize shipment", exact=True).click()
        tab.get_by_role("dialog").get_by_text(re.compile("Expected / accepted")).wait_for()
        assert not tab.get_by_role("dialog").locator("input").count()
    page.evaluate("navigator.locks.request('gbos:v1', () => new Promise(ok => {window.releaseTestLock=ok})); void 0")
    page.wait_for_function("typeof window.releaseTestLock === 'function'")
    for tab in [page, peer]:
        tab.get_by_role("dialog").get_by_role("button", name="Authorize recovery").click()
    page.evaluate("window.releaseTestLock()")
    page.wait_for_function("JSON.parse(localStorage.getItem('gbos:v1')).shipments[0].status === 'delivered'")
    peer.close()
    page.reload()
    page.get_by_text("General Ledger", exact=True).first.wait_for()
    after = page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
    assert after["shipments"][0]["status"] == "delivered"
    assert len(after["shipments"][0]["events"]) == len(data["shipments"][0]["events"]) + 1
    assert len(after["ledger"]["journal"]) == len(data["ledger"]["journal"]) + 1
    assert after["ledger"]["journal"][:-1] == data["ledger"]["journal"]
    assert after["ledger"]["journal"][-1]["lines"][0]["amountMinor"] == "10000000"
    for key in ["moves", "products", "accounts", "entries", "requests", "treasuryOps", "receipts"]:
        assert after[key] == data[key], key
    page.close()
    print("Backup copy: reviewed opening document, authorized journal, synchronized delivery, reloaded; financial and physical history preserved")


if __name__ == "__main__":
    dist = Path(__file__).resolve().parents[1] / "dist"
    if not (dist / "index.html").is_file():
        raise SystemExit("Build the application before running this test.")
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(AppHandler, directory=dist)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as runner:
            browser = runner.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            for viewport_width in (1366, 390):
                check_viewport(browser, f"http://127.0.0.1:{server.server_port}", viewport_width)
            path = os.getenv("ERP_A1_BACKUP")
            if path:
                check_historical_copy(browser, f"http://127.0.0.1:{server.server_port}", path)
            browser.close()
        server.shutdown()
