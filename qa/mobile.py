"""Mobile viewport pass: map, drawer as bottom sheet, full view, compare tray.

    ~/stmsn-misc-viz/.venv/bin/python -u qa/mobile.py --width 390 --height 844
"""

from harness import browser, parse_args, shot, wait_idle, wait_ready


def main() -> None:
    args = parse_args()
    with browser(args) as page:
        page.goto(args.url + "#map=16.4/43.0731/-89.3946")
        wait_ready(page)
        wait_idle(page)
        shot(page, "40-mobile-map")

        pt = page.evaluate("""([w, h]) => {
            const m = window.__app.map, c = window.__app.city();
            const fs = m.queryRenderedFeatures([[w/2 - 80, h/2 - 120], [w/2 + 80, h/2 + 40]], { layers: ['sites-fill'] });
            for (const f of fs) {
                const i = c.index.get(String(f.id));
                if (i === undefined || !c.taxed[i]) continue;
                const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
                let x = 0, y = 0; for (const [a, b] of ring) { x += a; y += b; }
                const p = m.project([x / ring.length, y / ring.length]);
                const hit = m.queryRenderedFeatures([p.x, p.y], { layers: ['sites-fill'] })[0];
                if (hit && hit.id === f.id) return [p.x, p.y];
            }
            return [w/2, h/2 - 60];
        }""", [args.width, args.height])
        page.mouse.click(pt[0], pt[1])
        page.wait_for_selector(".drawer.open")
        page.wait_for_function("!document.querySelector('#drawer .skeleton')", timeout=90000)
        page.wait_for_timeout(400)
        shot(page, "41-mobile-drawer")

        page.click("text=Open full view")
        page.wait_for_function("document.querySelectorAll('.pv .chart-panel svg').length >= 3", timeout=90000)
        page.wait_for_timeout(600)
        shot(page, "42-mobile-full")
        page.evaluate("() => { document.querySelector('#pv').scrollTop = 1400; }")
        page.wait_for_timeout(300)
        shot(page, "43-mobile-full-scrolled")
        page.click("text=← Back to map")
        page.wait_for_timeout(400)

        page.evaluate("() => window.__app.store.set({ selection: null })")
        page.wait_for_timeout(300)
        shot(page, "44-mobile-closed")
        overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth")
        print("  horizontal overflow:", overflow)


if __name__ == "__main__":
    main()
