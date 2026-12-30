"""Local preview for the black hole page, without browser caching.

Run: python3 prototypes/serve.py   then open http://localhost:5180/
Other devices on the same Wi-Fi can open http://<this Mac's address>:5180/
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


root = Path(__file__).resolve().parent / "blackhole"
ThreadingHTTPServer(("0.0.0.0", 5180), partial(NoCache, directory=str(root))).serve_forever()
