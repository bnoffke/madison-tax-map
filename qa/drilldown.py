"""Drill-down QA: drawer, full view, small-map neighbor switch, condo building/unit, search.

    ~/stmsn-misc-viz/.venv/bin/python qa/drilldown.py
"""

import sys
import time

from harness import browser, jump, parse_args, shot, wait_idle, wait_ready

CONDO_SITE = "080924400635"  # 91 Golf Pkwy, many parcels on one site


def wait_for(page, js: str, timeout_s: float = 60) -> float:
    t0 = time.time()
    page.wait_for_function(js, timeout=timeout_s * 1000)
    return time.time() - t0


def check(failures: list[str], ok: bool, label: str) -> None:
    print(f"  {'ok  ' if ok else 'FAIL'} {label}")
    if not ok:
        failures.append(label)


def main() -> None:
    args = parse_args()
    failures: list[str] = []
    with browser(args) as page:
        page.goto(args.url + "#map=16.6/43.0713/-89.3962")
        wait_ready(page)
        wait_idle(page)

        # Click the center of a rendered, taxed parcel near the screen center
        pt = page.evaluate("""([w, h]) => {
            const m = window.__app.map, c = window.__app.city();
            const fs = m.queryRenderedFeatures([[w/2 - 120, h/2 - 120], [w/2 + 120, h/2 + 120]], { layers: ['sites-fill'] });
            for (const f of fs) {
                const i = c.index.get(String(f.id));
                if (i === undefined || !c.taxed[i]) continue;
                const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
                let x = 0, y = 0; for (const [a, b] of ring) { x += a; y += b; }
                const p = m.project([x / ring.length, y / ring.length]);
                const hit = m.queryRenderedFeatures([p.x, p.y], { layers: ['sites-fill'] })[0];
                if (hit && hit.id === f.id) return [p.x, p.y];
            }
            return [w/2, h/2];
        }""", [args.width, args.height])
        page.mouse.click(pt[0], pt[1])
        page.wait_for_selector(".drawer.open")
        t = wait_for(page, "!document.querySelector('#drawer .skeleton')")
        print(f"  drawer details in {t:.2f}s")
        shot(page, "20-drawer")

        # Full view
        page.click("text=Open full view")
        page.wait_for_selector(".pv.open")
        t = wait_for(page, "document.querySelectorAll('.pv .chart-panel svg').length >= 3", 90)
        print(f"  charts in {t:.2f}s")
        wait_for(page, "!document.querySelector('.pv .skeleton')", 60)
        page.wait_for_timeout(800)
        shot(page, "21-full-view")
        curved = page.evaluate("() => [...document.querySelectorAll('.pv .chart-panel svg path')].filter((p) => /C/.test(p.getAttribute('d') || '')).length")
        check(failures, curved == 0, f"chart lines are straight ({curved} curved paths)")
        schools = page.evaluate("() => /school/i.test([...document.querySelectorAll('.pv dl.kv dt')].map((d) => d.textContent).join('|'))")
        check(failures, not schools, "no school rows in the property card")
        places = page.evaluate("() => window.__app.map.getStyle().layers.filter((l) => l['source-layer'] === 'place').length")
        check(failures, places == 0, "basemap has no place-name layers")
        page.evaluate("() => { document.querySelector('#pv').scrollTop = 900; }")
        page.wait_for_timeout(300)
        shot(page, "22-full-view-scrolled")
        page.evaluate("() => { document.querySelector('#pv').scrollTop = 0; }")

        # Click a neighbor in the small map (offset from its center)
        box = page.locator(".minimap").bounding_box()
        before = page.evaluate("() => window.__app.store.get().selection.siteId")
        after = before
        for dx, dy in [(70, 10), (-70, 10), (0, 80), (0, -80), (110, 60), (-110, -60)]:
            page.mouse.click(box["x"] + box["width"] / 2 + dx, box["y"] + box["height"] / 2 + dy)
            page.wait_for_timeout(500)
            after = page.evaluate("() => window.__app.store.get().selection.siteId")
            if after != before:
                break
        print(f"  minimap switch: {before} -> {after}")
        check(failures, after != before, "minimap click changes the selection")
        wait_for(page, "document.querySelectorAll('.pv .chart-panel svg').length >= 3", 90)
        page.wait_for_timeout(600)
        sel = page.evaluate("""([a, b]) => {
            const m = window.__app.minimap();
            const st = (id) => m.getFeatureState({ source: 'sites', sourceLayer: 'sites', id }).sel === true;
            return [st(a), st(b)];
        }""", [before, after])
        check(failures, sel == [False, True], f"minimap highlight moved to the new parcel (old, new = {sel})")
        h1 = page.evaluate("() => document.querySelector('.pv-head h1').textContent")
        city_addr = page.evaluate("(id) => { const c = window.__app.city(); return c.sites.addr[c.index.get(id)]; }", after)
        check(failures, (city_addr or "") in h1, f"heading shows the new parcel ({h1!r})")
        shot(page, "23-full-view-neighbor")

        # Back to map
        page.click("text=← Back to map")
        page.wait_for_timeout(400)
        print("  back: full =", page.evaluate("() => window.__app.store.get().full"))
        main_sel = page.evaluate("(id) => window.__app.map.getFeatureState({ source: 'sites', sourceLayer: 'sites', id }).sel === true", after)
        check(failures, main_sel, "main map highlights the same parcel after Back")

        # Condo / multi-parcel site: whole building, then a unit
        page.goto(args.url + ("&" if "?" in args.url else "?") + f"site={CONDO_SITE}&view=full")
        wait_ready(page)
        wait_for(page, "document.querySelector('.units-table')", 90)
        wait_for(page, "document.querySelectorAll('.pv .chart-panel svg').length >= 3", 120)
        page.wait_for_timeout(800)
        shot(page, "24-building")
        page.evaluate("() => document.querySelector('.units-table').scrollIntoView()")
        page.wait_for_timeout(300)
        shot(page, "25-building-units")
        page.click(".units-table tbody tr:nth-child(3)")
        wait_for(page, "document.querySelectorAll('.pv .chart-panel svg').length >= 3", 90)
        page.wait_for_timeout(600)
        page.evaluate("() => { document.querySelector('#pv').scrollTop = 0; }")
        shot(page, "26-unit")
        print("  unit selection:", page.evaluate("() => window.__app.store.get().selection"))

        # Search
        page.click("text=← Back to map")
        page.fill(".search input", "602 w wash")
        page.wait_for_selector(".search-results li[role=option]", timeout=60000)
        shot(page, "27-search")
        on_top = page.evaluate("""() => {
            const li = document.querySelectorAll('.search-results li[role=option]');
            const last = li[li.length - 1], r = last.getBoundingClientRect();
            return last.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }""")
        check(failures, on_top, "search results draw above the controls card")
        page.keyboard.press("Enter")
        page.wait_for_timeout(2500)
        wait_idle(page)
        shot(page, "28-search-picked")

    if failures:
        print(f"FAILED: {len(failures)}")
        sys.exit(1)
    print("drilldown: all checks passed")


if __name__ == "__main__":
    main()
