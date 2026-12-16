"""Experiment: lake bytes for the sites query under different DuckDB settings.

Each case runs in a fresh, cache-less browser context against the dev server.
Costs a few tens of MB of GCS egress per case; run rarely.

    ~/stmsn-misc-viz/.venv/bin/python -u qa/readahead.py
"""

import json
import sys
import time

from playwright.sync_api import sync_playwright

from harness import ARGS

URL = "http://127.0.0.1:5173/src/theme.css"
SQL = """select site_parcel_id as id, parcel_address as addr, property_class as cls,
  property_use as use, area_plan_name as ap, alder_district_name as ad,
  coalesce(len(parcel_ids), 1)::int as np,
  coalesce(current_land_value::double,'NaN'::double) a, coalesce(current_improvement_value::double,'NaN'::double) b,
  coalesce(current_total_value::double,'NaN'::double) c, coalesce(net_taxes::double,'NaN'::double) d,
  coalesce(lot_size::double,'NaN'::double) e, coalesce(total_dwelling_units::double,'NaN'::double) f,
  coalesce(net_taxes_per_sqft_lot::double,'NaN'::double) g, coalesce(land_value_per_sqft_lot::double,'NaN'::double) h,
  coalesce(land_value_alignment_index::double,'NaN'::double) i
  from silver.fact_sites where parcel_year = 2026"""

CASES = {
    "default": [],
    "no_prefetch": ["SET disable_parquet_prefetching = true"],
}


def run(pw, name, settings):
    browser = pw.chromium.launch(headless=True, args=ARGS)
    ctx = browser.new_context()
    page = ctx.new_page()
    lake = {"bytes": 0, "requests": 0}
    phase = {"on": False}

    def done(req):
        if phase["on"] and "stmsn-lake" in req.url:
            s = req.sizes()
            lake["bytes"] += s.get("responseBodySize", 0)
            lake["requests"] += 1

    ctx.on("requestfinished", done)
    page.goto(URL)
    page.evaluate("async () => { window.__db = await (await import('/src/data/duckdb.ts')).connect(); }")
    for s in settings:
        page.evaluate("(s) => window.__db.query(s)", s)
    phase["on"] = True
    t0 = time.time()
    n = page.evaluate("async (q) => (await window.__db.table(q)).numRows", SQL)
    secs = time.time() - t0
    page.wait_for_timeout(500)
    browser.close()
    return {"case": name, "rows": n, "seconds": round(secs, 1), "lake_MB": round(lake["bytes"] / 1e6, 2), "requests": lake["requests"]}


def main():
    names = sys.argv[1:] or list(CASES)
    with sync_playwright() as pw:
        for name in names:
            print(json.dumps(run(pw, name, CASES[name])), flush=True)


if __name__ == "__main__":
    main()
