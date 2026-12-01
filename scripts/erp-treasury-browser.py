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
args.add_argument("--proof-directory", type=Path)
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
        def local_evidence(req):
            directory = options.proof_directory
            if not directory:
                return None
            host = urlsplit(req.url).hostname
            if host == "gateway-api.circle.com" and req.method == "GET":
                for i, op in enumerate(snapshot["data"]["treasuryOps"], 1):
                    if urlsplit(req.url).path == "/v1/transfer/" + op["transferId"]:
                        return json.loads((directory / f"a3-circle-detail-{i}.json").read_text())
                return None
            if host != "rpc.mainnet.arc.io" or req.method != "POST":
                return None
            records = [json.loads(f.read_text()) for f in [*directory.glob("a3-receipt-?.json"), *directory.glob("a3-burn-?.json")]]
            def read(msg):
                method, params = msg["method"], msg.get("params", [])
                value = None
                if method == "eth_chainId":
                    value = "0x13b2"
                elif method == "eth_getTransactionReceipt":
                    value = next((r["receipt"] for r in records if r["receipt"]["transactionHash"] == params[0]), None)
                elif method == "eth_getBlockByNumber":
                    if params[0] == "finalized":
                        value = {"number": records[0]["finalizedThrough"], "transactions": []}
                    else:
                        value = next(({**r["block"], "transactions": []} for r in records if r["block"]["number"] == params[0]), None)
                elif method == "eth_getLogs":
                    topics = params[0]["topics"]
                    value = [l for r in records for l in r["receipt"]["logs"] if len(l["topics"]) == len(topics) and all(t is None or t.lower() == a.lower() for t,a in zip(topics,l["topics"]))]
                return {"id": msg["id"], "jsonrpc": "2.0", "result": value}
            body = req.post_data_json
            return [read(m) for m in body] if isinstance(body, list) else read(body)

        def route_static(route):
            req = route.request
            evidence = local_evidence(req)
            if evidence is not None:
                return route.fulfill(json=evidence)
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
        page.goto(origin,timeout=120000)
        page.evaluate("(d)=>localStorage.setItem('gbos:v1', JSON.stringify(d))", snapshot["data"])
        page.reload(timeout=120000)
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
        page.reload(timeout=120000)
        page.get_by_text("Movimentação de USDC", exact=True).wait_for()
        assert re.search(r"Recebido\s+0,600421.*Enviado\s+0,30.*Operações\s+3", page.locator("main").inner_text(), re.S | re.I)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        restored = page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
        for key in ("treasuryOps", "requests", "accounts", "products", "moves", "entries", "receipts", "shipments"):
            assert restored[key] == snapshot["data"][key], key
        assert restored["ledger"]["journal"] == snapshot["data"]["ledger"]["journal"]
        if width == 1366 and options.proof_directory:
            page.get_by_role("button", name="en", exact=True).click()
            page.locator("[data-nav-item]:visible").filter(has_text=re.compile("^Accounting")).first.click()
            page.get_by_text("Reconciliation", exact=True).first.click()
            for index,op in enumerate(snapshot["data"]["treasuryOps"], 1):
                detail = page.locator("details").filter(has_text=op["txHash"]).filter(has_text="AttestationUsed").first
                if detail.get_attribute("open") is None:
                    detail.locator("summary").click()
                detail.get_by_role("button",name="Verify Gateway fee",exact=True).click()
                detail.get_by_role("button",name="Check breakdown with Circle").click()
                detail.get_by_text("0.014959 USDC",exact=True).wait_for()
                detail.get_by_role("button",name="Record verified fee",exact=True).click()
                page.wait_for_function("(n)=>JSON.parse(localStorage.getItem('gbos:v1')).ledger.journal.length===n",arg=8+index)
            page.reload(timeout=120000)
            data = page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
            assert data["ledger"]["journal"][:8] == snapshot["data"]["ledger"]["journal"]
            assert [f["amountMinor"] for f in data["ledger"]["fees"]] == ["18459","18459"]
            assert data["accounts"] == snapshot["data"]["accounts"]
            print("Historical mint, burn and Circle responses replayed in the real reconciliation UI; two authorized fees and original eight entries persisted.",flush=True)
        assert not errors, errors
        print(width, "px: Gateway principal, three events, 7/30/90 days, PT/EN, theme, refresh and eight immutable entries passed", flush=True)
        page.close()
    browser.close()
