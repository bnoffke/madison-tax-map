"""Smoke test: boot, zoom through overlays, switch metric/overlay, hover, select.

    ~/stmsn-misc-viz/.venv/bin/python qa/smoke.py [--url ...] [--cold] [--only map]
"""

from harness import browser, jump, marks, parse_args, report, shot, wait_idle, wait_ready

CAPITOL = (-89.3841, 43.0747)
NEAR_EAST = (-89.3655, 43.0855)


def main() -> None:
    args = parse_args(lambda p: p.add_argument("--only", default="all"))
    with browser(args) as page:
        page.goto(args.url)
        page.wait_for_selector(".maplibregl-canvas")
        wait_idle(page)
        shot(page, "01-first-paint")
        secs = wait_ready(page)
        print(f"  metrics ready after {secs:.1f}s more")
        wait_idle(page)
        shot(page, "02-metrics-z11")
        report("marks", marks(page))

        for z, name in [(12.35, "03-fade-z12.35"), (14, "04-z14"), (16.2, "05-z16")]:
            jump(page, z, *CAPITOL)
            shot(page, name)

        # Metric switch timing
        t = page.evaluate("""() => {
            const t0 = performance.now();
            window.__app.store.set({ metric: 'lv' });
            return performance.now() - t0;
        }""")
        print(f"  metric switch (sync work): {t:.1f} ms")
        wait_idle(page)
        shot(page, "06-z16-landvalue")

        # Hover tooltip on a parcel at the center of the screen
        page.mouse.move(args.width / 2, args.height / 2)
        page.wait_for_timeout(300)
        shot(page, "07-hover")

        # Overlay modes
        page.evaluate("() => window.__app.store.set({ mode: 'alder_districts', metric: 'ts' })")
        jump(page, 11.3)
        shot(page, "08-districts-aggonly")
        page.evaluate("() => window.__app.store.set({ mode: 'auto', area: 'alder_districts', metric: 'ai' })")
        jump(page, 11.3)
        shot(page, "09-auto-districts")
        jump(page, 13.5, *NEAR_EAST)
        shot(page, "10-auto-z13.5-ai")

        if args.only in ("all", "select"):
            page.mouse.click(args.width / 2, args.height / 2)
            page.wait_for_timeout(1500)
            shot(page, "11-selected")


if __name__ == "__main__":
    main()
