"""Compare QA: pair (parcels), groups with shift-drag box select, district groups.

    ~/stmsn-misc-viz/.venv/bin/python -u qa/compare.py
"""

from harness import browser, jump, parse_args, shot, wait_idle, wait_ready

PICK_JS = """([w, h, n]) => {
    const m = window.__app.map, c = window.__app.city();
    const fs = m.queryRenderedFeatures([[w/2 - 200, h/2 - 150], [w/2 + 200, h/2 + 150]], { layers: ['sites-fill'] });
    const out = [], seen = new Set();
    for (const f of fs) {
        const id = String(f.id);
        const i = c.index.get(id);
        if (seen.has(id) || i === undefined || !c.taxed[i]) continue;
        const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
        let x = 0, y = 0; for (const [a, b] of ring) { x += a; y += b; }
        const p = m.project([x / ring.length, y / ring.length]);
        const hit = m.queryRenderedFeatures([p.x, p.y], { layers: ['sites-fill'] })[0];
        if (!hit || String(hit.id) !== id) continue;
        seen.add(id); out.push([p.x, p.y]);
        if (out.length >= n) break;
    }
    return out;
}"""


def compare_state(page):
    return page.evaluate("""() => { const c = window.__app.store.get().compare;
        return c && { mode: c.mode, pair: c.pair.length, g1: c.group1.length, g2: c.group2.length, active: c.active, open: c.open }; }""")


def main() -> None:
    args = parse_args()
    with browser(args) as page:
        page.goto(args.url + "#map=16.2/43.0745/-89.3925")
        wait_ready(page)
        wait_idle(page)

        # Pair mode: three clicks -> FIFO keeps the last two
        page.click("button:has-text('Compare')")
        page.wait_for_selector(".tray:not(.hidden)")
        pts = page.evaluate(PICK_JS, [args.width, args.height, 3])
        for x, y in pts:
            page.mouse.click(x, y)
            page.wait_for_timeout(250)
        print("  pair:", compare_state(page))
        shot(page, "30-pair-tray")
        page.click(".tray .btn.primary")
        page.wait_for_selector(".sheet:not([hidden])")
        page.wait_for_timeout(300)
        shot(page, "31-pair-sheet")
        page.click(".sheet-head .btn")

        # Groups: box-select group 1, click-add group 2
        page.click(".tray button:has-text('Groups')")
        page.wait_for_timeout(200)
        cx, cy = args.width / 2, args.height / 2
        page.keyboard.down("Shift")
        page.mouse.move(cx - 260, cy - 120)
        page.mouse.down()
        page.mouse.move(cx - 60, cy + 40, steps=8)
        page.mouse.up()
        page.keyboard.up("Shift")
        page.wait_for_timeout(300)
        print("  box group1:", compare_state(page))
        shot(page, "32-group1-box")
        page.click(".tray button:has-text('Next: Group 2')")
        page.keyboard.down("Shift")
        page.mouse.move(cx + 60, cy - 120)
        page.mouse.down()
        page.mouse.move(cx + 260, cy + 40, steps=8)
        page.mouse.up()
        page.keyboard.up("Shift")
        page.wait_for_timeout(300)
        print("  box group2:", compare_state(page))
        shot(page, "33-groups-tray")
        page.click(".tray button:has-text('Compare groups')")
        page.wait_for_selector(".sheet:not([hidden])")
        page.wait_for_timeout(300)
        shot(page, "34-groups-sheet")
        page.click(".sheet-head .btn")

        # Mixed overlays blocked: zoom out to districts and click one
        page.evaluate("() => window.__app.store.set({ mode: 'alder_districts' })")
        jump(page, 11.2, -89.40, 43.075)
        wait_idle(page)
        page.mouse.click(cx + 420, cy + 60)  # District 16
        page.wait_for_timeout(300)
        print("  mixed msg:", page.inner_text(".tray .msg"))
        shot(page, "35-mixed-blocked")

        # District groups
        page.click(".tray button:has-text('Clear')")
        page.mouse.click(cx + 380, cy - 130)  # District 3
        page.wait_for_timeout(200)
        page.mouse.click(cx + 330, cy - 300)  # District 17
        page.click(".tray button:has-text('Next: Group 2')")
        page.mouse.click(cx - 45, cy + 90)  # District 13
        page.wait_for_timeout(300)
        print("  district groups:", compare_state(page))
        page.click(".tray button:has-text('Compare groups')")
        page.wait_for_selector(".sheet:not([hidden])")
        page.wait_for_timeout(400)
        shot(page, "36-district-groups")
        page.keyboard.press("Escape")
        page.click(".tray button[aria-label='Exit compare']")
        page.wait_for_timeout(300)
        print("  exit:", compare_state(page))


if __name__ == "__main__":
    main()
