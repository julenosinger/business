"""Read-only HTTPS acceptance gate for a deployed Pages + Bun release."""
import argparse
import json
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify(origin, pages_sha, backend_sha):
    url = urlsplit(origin)
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ("", "/"):
        raise ValueError("Expected a clean HTTPS origin")
    opener = build_opener(NoRedirect)
    checks = []
    for path, expected in [("/api/health", 200), ("/api/chat/status", 200), ("/api/ledger", 401), ("/api/operations/status", 401)]:
        req = Request(origin.rstrip("/") + path, headers={"Accept": "application/json", "User-Agent": "GBOS-Preview-Check/1"})
        try:
            response = opener.open(req, timeout=25)
        except HTTPError as e:
            response = e
        with response:
            if response.headers.get_content_type() != "application/json":
                raise ValueError(f"{path} HTTP {response.status}: invalid content type")
            body = json.load(response)
            release = response.headers.get("x-gbos-pages-release")
            ok = response.status == expected and release == pages_sha and isinstance(body, dict)
            if path == "/api/health":
                ok = ok and body.get("service") == "gbos-bun" and body.get("database") == "file" and body.get("release") == backend_sha
            elif path == "/api/chat/status":
                ok = ok and body.get("authenticated") is False and "provider" in body
            else:
                ok = ok and body.get("error") == "unauthorized"
            # Allow only public diagnostics into logs.
            print(path, response.status, "pages", release or body.get("release"), "error", body.get("error"), "passed", ok, flush=True)
            checks.append(ok)
    return all(checks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    parser.add_argument("pages_sha", type=str)
    parser.add_argument("--backend-sha")
    args = parser.parse_args()
    shas = [args.pages_sha, args.backend_sha or args.pages_sha]
    if not all(re.fullmatch(r"[0-9a-f]{40}", sha) for sha in shas):
        parser.error("A full Git SHA is required")
    raise SystemExit(0 if verify(args.origin, *shas) else 1)
