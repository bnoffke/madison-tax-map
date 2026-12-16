"""Shared Playwright helpers for headless QA.

Run with the Playwright install in ~/stmsn-misc-viz/.venv, e.g.:

    ~/stmsn-misc-viz/.venv/bin/python qa/smoke.py [--url http://127.0.0.1:5173/] [--cold]

A persistent profile (qa/.profile) keeps the IndexedDB cache between runs so
routine QA does not re-download city data from GCS (it is billed). Pass --cold
for a clean profile when measuring first-visit performance.
"""

from __future__ import annotations

import argparse
import json
import shutil
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"
PROFILE = ROOT / ".profile"
ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]


def parse_args(extra=None) -> argparse.Namespace:
    p = argparse.ArgumentParser()
    p.add_argument("--url", default="http://127.0.0.1:5173/")
    p.add_argument("--cold", action="store_true", help="start from an empty browser profile")
    p.add_argument("--width", type=int, default=1440)
    p.add_argument("--height", type=int, default=900)
    if extra:
        extra(p)
    return p.parse_args()


@contextmanager
def browser(args: argparse.Namespace, profile: Path = PROFILE):
    OUT.mkdir(exist_ok=True)
    if args.cold and profile.exists():
        shutil.rmtree(profile)
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            str(profile),
            headless=True,
            args=ARGS,
            viewport={"width": args.width, "height": args.height},
            device_scale_factor=1,
        )
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("console", lambda m: m.type in ("error", "warning") and print(f"  [console.{m.type}] {m.text[:300]}"))
        page.on("pageerror", lambda e: print(f"  [pageerror] {e}"))
        try:
            yield page
        finally:
            ctx.close()


def wait_ready(page, timeout_s: float = 90) -> float:
    t0 = time.time()
    page.wait_for_function("window.__app && window.__app.metricsReady === true", timeout=timeout_s * 1000)
    return time.time() - t0


def wait_idle(page, timeout_ms: int = 30000) -> None:
    """Wait until the map has loaded all visible tiles and finished rendering."""
    page.wait_for_function("window.__app && window.__app.map", timeout=timeout_ms)
    page.evaluate(
        """(t) => new Promise((res) => {
            const m = window.__app.map;
            const done = () => res(true);
            if (m.loaded() && m.areTilesLoaded()) { requestAnimationFrame(() => requestAnimationFrame(done)); return; }
            m.once('idle', done);
            setTimeout(done, t);
        })""",
        timeout_ms,
    )


def jump(page, zoom: float, lng: float = -89.4012, lat: float = 43.0731) -> None:
    page.evaluate("([z, lng, lat]) => { window.__app.map.jumpTo({ zoom: z, center: [lng, lat] }); }", [zoom, lng, lat])
    wait_idle(page)


def shot(page, name: str) -> Path:
    path = OUT / f"{name}.png"
    page.screenshot(path=str(path))
    print(f"  {time.strftime("%H:%M:%S")} screenshot {path.name}", flush=True)
    return path


def marks(page) -> dict:
    return page.evaluate(
        "() => Object.fromEntries(performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)]))"
    )


def bytes_by_host(page) -> dict:
    entries = page.evaluate(
        "() => performance.getEntriesByType('resource').map(e => [e.name, e.transferSize, e.encodedBodySize])"
    )
    out: dict[str, dict] = {}
    for name, transfer, encoded in entries:
        u = urlparse(name)
        host = u.netloc or u.scheme
        if "stmsn-meta/catalog" in name:
            host = "gcs:catalog"
        elif "stmsn-lake" in name:
            host = "gcs:lake"
        elif "stmsn-meta/tiles" in name:
            host = "gcs:tiles"
        b = out.setdefault(host, {"requests": 0, "bytes": 0})
        b["requests"] += 1
        # transferSize is 0 for cached or opaque cross-origin entries; fall back to body size.
        b["bytes"] += transfer or encoded or 0
    return out


def report(title: str, data) -> None:
    print(f"\n== {title}")
    print(json.dumps(data, indent=2))
