"""Smoke test the production bundle using Python Playwright and local Chromium."""
import os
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
            browser.close()
        server.shutdown()
