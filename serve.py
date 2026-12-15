#!/usr/bin/env python3
"""Serve Reflex Lab on localhost and open it in the default browser.

Reflex Lab has no build step and works by opening index.html directly.
This script is just a convenience if you prefer a local HTTP origin.

    python serve.py
    python serve.py --port 9000 --no-open
"""

from __future__ import annotations

import argparse
import functools
import http.server
import sys
import threading
import webbrowser
from pathlib import Path


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    """Static file handler that keeps files fresh and the console quiet."""

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Reflex Lab locally on http://127.0.0.1")
    parser.add_argument("--port", type=int, default=8765, help="Port to try first (default: 8765)")
    parser.add_argument("--no-open", action="store_true", help="Do not open a browser window")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    handler = functools.partial(QuietHandler, directory=str(root))

    server = None
    for port in range(args.port, args.port + 20):
        try:
            server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
            break
        except OSError:
            continue

    if server is None:
        print(f"Could not find a free port near {args.port}. Try --port.", file=sys.stderr)
        return 1

    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"Reflex Lab is running at {url}")
    print("Press Ctrl+C to stop.")

    if not args.no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
