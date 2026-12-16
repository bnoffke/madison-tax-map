"""Performance budgets: boot marks, metric/overlay switch, drill-down queries, bytes per host.

    ~/stmsn-misc-viz/.venv/bin/python -u qa/perf.py           # warm (cached profile)
    ~/stmsn-misc-viz/.venv/bin/python -u qa/perf.py --cold    # first visit (billed GCS egress)
    # against local web assets (scripts/dev-assets.py) before they are published:
    ~/stmsn-misc-viz/.venv/bin/python -u qa/perf.py --cold --url 'http://127.0.0.1:5173/?manifest=/dev-assets/manifest.json'

"Data before interaction" counts every byte except the app's own origin (dev
servers serve unbundled modules), up to the first hover: what a visitor who
only looks at the map downloads.

Bytes come from Playwright's network events (request.sizes()), which include
worker and cross-origin fetches that resource timing hides or zeroes.
"""

import json
import sys
from urllib.parse import urlparse

from harness import OUT, ROOT, browser, parse_args, wait_idle, wait_ready, marks

# map:first-idle is reported but not enforced: headless SwiftShader renders on the
# CPU, so idle and frame times here overstate what a GPU-backed browser sees.
BUDGET_WARM = {"metrics:painted": 1500}
# Web assets published: first paint without DuckDB. The DuckDB fallback is much slower.
BUDGET_COLD = {"metrics:painted": 4000}
BUDGET_COLD_FALLBACK = {"metrics:painted": 40000}
SWITCH_SYNC_MS = 100
DRAWER_MS = 2000
COLD_DATA_MB = 6.0  # data before interaction, cold, with web assets
QUERY_MB = 1.0  # each drill-down query (site detail = parcels + YoY; tax history), lake bytes


def host_of(url: str) -> str:
    if "/dev-assets/" in url:
        return "assets (dev)"
    if "stmsn-meta/tiles/assets" in url:
        return "gcs:assets"
    if "stmsn-meta/catalog" in url:
        return "gcs:catalog"
    if "stmsn-lake" in url:
        return "gcs:lake"
    if "stmsn-meta/tiles" in url:
        return "gcs:tiles"
    u = urlparse(url)
    return u.netloc or u.scheme


def main() -> None:
    args = parse_args()
    failures: list[str] = []
    traffic: dict[str, dict] = {}
    log: list[dict] = []

    def on_done(req):
        try:
            s = req.sizes()
            n = s.get("responseBodySize", 0) + s.get("responseHeadersSize", 0)
        except Exception:
            n = 0
        h = traffic.setdefault(host_of(req.url), {"requests": 0, "bytes": 0})
        h["requests"] += 1
        h["bytes"] += max(n, 0)
        t = req.timing
        log.append({"url": req.url[:200], "bytes": max(n, 0), "start": round(t.get("startTime", 0)),
                    "ms": round(t.get("responseEnd", 0)), "range": req.headers.get("range")})

    # Separate profile per origin so --cold never wipes the dev server's warm cache.
    profile = ROOT / f".profile-{urlparse(args.url).port or 80}"
    with browser(args, profile) as page:
        page.context.on("requestfinished", on_done)
        page.goto(args.url + "#map=14.2/43.0731/-89.4012")
        wait_ready(page, 120)
        wait_idle(page)
        m = marks(page)
        assets = "data:assets" in m
        app_host = urlparse(args.url).netloc
        data_mb = sum(v["bytes"] for k, v in traffic.items() if k != app_host) / 1e6
        if args.cold and assets and data_mb > COLD_DATA_MB:
            failures.append(f"cold data before interaction = {data_mb:.1f} MB (budget {COLD_DATA_MB})")
        budget = (BUDGET_COLD if assets else BUDGET_COLD_FALLBACK) if args.cold else BUDGET_WARM
        for k, limit in budget.items():
            v = m.get(k)
            if v is None or v > limit:
                failures.append(f"{k} = {v} ms (budget {limit})")

        # Metric and overlay switches: synchronous work plus the next two frames.
        def timed(js: str) -> float:
            return page.evaluate(
                """(js) => new Promise((res) => {
                    const t0 = performance.now();
                    (new Function(js))();
                    requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now() - t0)));
                })""",
                js,
            )

        def sync_only(js: str) -> float:
            return page.evaluate("(js) => { const t0 = performance.now(); (new Function(js))(); return performance.now() - t0; }", js)

        steps = {
            "metric lv": "window.__app.store.set({ metric: 'lv' })",
            "metric ai": "window.__app.store.set({ metric: 'ai' })",
            "metric nt": "window.__app.store.set({ metric: 'nt' })",
            "overlay parcels": "window.__app.store.set({ mode: 'parcels' })",
            "overlay auto": "window.__app.store.set({ mode: 'auto' })",
        }
        # Median of three passes: switch + next two frames (SwiftShader renders on the CPU,
        # so frames are slower than on a GPU); also the synchronous JS part alone.
        runs = {k: [] for k in steps}
        sync = {k: [] for k in steps}
        for _ in range(3):
            for k, js in steps.items():
                runs[k].append(timed(js))
                page.wait_for_timeout(150)
        for _ in range(3):
            for k, js in steps.items():
                sync[k].append(sync_only(js))
                page.wait_for_timeout(150)
        switches = {k: sorted(v)[1] for k, v in runs.items()}
        switch_sync = {k: round(sorted(v)[1], 1) for k, v in sync.items()}
        for k, v in switch_sync.items():
            if v > SWITCH_SYNC_MS:
                failures.append(f"switch {k} JS = {v:.0f} ms (budget {SWITCH_SYNC_MS})")

        # Drawer details after a hover has prewarmed DuckDB (what a real visitor does).
        page.mouse.move(args.width / 2 + 40, args.height / 2)
        page.wait_for_function("!!window.__app.details", timeout=5000)
        # A click passes the feature's bounds as a bbox hint; mimic that with known x/y.
        page.evaluate("""async () => {
            const d = window.__app.details;
            d.hintPoint('070826403358', 788099.22425769, 473494.44871735);
            await d.site('070826403358');   // connection up, first-query costs paid
        }""")
        lake_before = sum(v["bytes"] for k, v in traffic.items() if k == "gcs:lake")
        drawer_ms = page.evaluate(
            """async () => {
                const d = window.__app.details;
                d.hintPoint('080924400635', 826450.28664968, 509901.33289378);
                const t0 = performance.now();
                await d.site('080924400635');
                return performance.now() - t0;
            }"""
        )
        page.wait_for_timeout(300)
        drawer_mb = (sum(v["bytes"] for k, v in traffic.items() if k == "gcs:lake") - lake_before) / 1e6
        if drawer_ms > DRAWER_MS:
            failures.append(f"drawer details = {drawer_ms:.0f} ms (budget {DRAWER_MS})")

        # Drill-down queries a full view runs, on parcels not touched above (no click hints).
        def lake_mb(js: str) -> tuple[float, float]:
            before = sum(v["bytes"] for k, v in traffic.items() if k == "gcs:lake")
            ms = page.evaluate("async (js) => { const t0 = performance.now(); await (new Function('return ' + js))(); return performance.now() - t0; }", js)
            page.wait_for_timeout(300)
            return round((sum(v["bytes"] for k, v in traffic.items() if k == "gcs:lake") - before) / 1e6, 2), round(ms)
        queries = {
            "site detail (no hint)": lake_mb("window.__app.details.site('070923212248')"),
            "tax history": lake_mb("window.__app.details.history(['070923212123'])"),
            "tax history (building)": lake_mb("window.__app.details.site('080924400635').then((d) => window.__app.details.history(d.parcels.map((p) => p.parcel_id)))"),
            "nearby": lake_mb("window.__app.details.nearby('070923212248', 788099.2, 473494.4)"),
        }
        for k, (mb, _) in queries.items():
            if assets and mb > QUERY_MB:
                failures.append(f"{k} read {mb} MB (budget {QUERY_MB})")

    total_mb = sum(h["bytes"] for h in traffic.values()) / 1e6
    gcs_mb = sum(h["bytes"] for k, h in traffic.items() if k.startswith("gcs:")) / 1e6

    result = {
        "mode": "cold" if args.cold else "warm",
        "marks": m,
        "switch_ms": {k: round(v, 1) for k, v in switches.items()},
        "switch_sync_ms": switch_sync,
        "drawer_details_ms": round(drawer_ms, 1),
        "drawer_lake_MB": round(drawer_mb, 2),
        "web_assets": assets,
        "data_before_interaction_MB": round(data_mb, 2),
        "queries_MB_ms": queries,
        "traffic": {k: {"requests": v["requests"], "MB": round(v["bytes"] / 1e6, 2)} for k, v in sorted(traffic.items(), key=lambda kv: -kv[1]["bytes"])},
        "total_MB": round(total_mb, 2),
        "gcs_MB": round(gcs_mb, 2),
        "failures": failures,
    }
    (OUT / f"perf-{result['mode']}.json").write_text(json.dumps(result, indent=2))
    (OUT / f"perf-{result['mode']}-requests.json").write_text(json.dumps(log, indent=1))
    print(json.dumps(result, indent=2))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
