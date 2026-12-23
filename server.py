#!/usr/bin/env python3
"""Filament Preview local server.

Serves the static site and one extra endpoint:

    GET /api/product?host=eu.store.bambulab.com&handle=pla-marble

which fetches a Bambu Lab store product page server-side (browsers block
that cross-origin), pulls the variant list (id -> colour name -> image)
out of the page's JSON-LD, and returns it as JSON:

    {"title": "PLA Marble",
     "variants": [{"id": "43964050964699", "name": "White Marble",
                   "image": "https://..."}, ...]}

Only Bambu Lab store hosts and simple product handles are accepted.
Standard library only. Usage:  python3 server.py [port]
"""

import json
import re
import sys
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ALLOWED_HOSTS = {"eu.store.bambulab.com", "store.bambulab.com"}
HANDLE_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
ROOT = Path(__file__).resolve().parent


def fetch_product(host: str, handle: str) -> dict:
    url = f"https://{host}/en/products/{handle}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/124 Safari/537.36"
            ),
            "Accept-Language": "en",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        html = resp.read().decode("utf-8", "ignore")

    title = None
    variants = []
    seen = set()
    for blob in re.findall(
        r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>',
        html,
        re.S | re.I,
    ):
        try:
            data = json.loads(blob)
        except (ValueError, TypeError):
            continue
        # Breadth-first so the top-level Product name wins over variants'.
        stack = [data]
        while stack:
            node = stack.pop(0)
            if isinstance(node, list):
                stack.extend(node)
            elif isinstance(node, dict):
                if node.get("@type") == "Product" and isinstance(
                    node.get("name"), str
                ):
                    title = title or node["name"]
                for v in node.get("hasVariant") or []:
                    vid = str(v.get("sku") or "")
                    if vid and vid not in seen:
                        seen.add(vid)
                        variants.append(
                            {
                                "id": vid,
                                "name": v.get("name", ""),
                                "image": v.get("image", ""),
                            }
                        )
                stack.extend(node.values())

    if not variants:
        raise LookupError("No variants found on that product page.")
    if "/" in title or " - " in title:
        # Title came from a variant ("PLA Basic - Jade White (10100) / …");
        # the product name is everything before the colour dash.
        base = re.sub(r"\s*\([^)]*\)\s*$", "", variants[0]["name"].split(" / ")[0])
        title = base.split(" - ")[0].strip() or title
    return {"title": title or handle, "handle": handle, "variants": variants}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path.startswith("/api/product"):
            self.handle_api_product()
            return
        super().do_GET()

    def handle_api_product(self):
        from urllib.parse import parse_qs, urlparse

        qs = parse_qs(urlparse(self.path).query)
        host = (qs.get("host") or ["eu.store.bambulab.com"])[0]
        handle = (qs.get("handle") or [""])[0]
        if host not in ALLOWED_HOSTS or not HANDLE_RE.match(handle):
            return self.send_json({"error": "Unsupported store link."}, 400)
        try:
            data = fetch_product(host, handle)
        except LookupError as e:
            return self.send_json({"error": str(e)}, 404)
        except Exception as e:  # network errors, HTTP errors, ...
            return self.send_json({"error": f"Could not fetch the product page ({e})."}, 502)
        self.send_json(data, 200)

    def send_json(self, payload, status):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):  # keep the console quiet
        pass


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Filament Preview running at http://127.0.0.1:{port}/")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
