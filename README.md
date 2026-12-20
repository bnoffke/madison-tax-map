# madison-tax-map

Map application to help people explore and understand property taxes in Madison, WI.

Live at <https://bnoffke.github.io/madison-tax-map/>.

A static, map-first site: parcel shapes stream from PMTiles, the map's numbers
come from small Parquet "web assets" published next to the tiles, and drill-downs
query the public DuckLake lakehouse through DuckDB-WASM in the browser. No server
of our own.

## What it does

- **Zoom-driven overlays.** Zoomed out, the map shows area plans (or alder
  districts). Zoom in and it cross-fades to individual parcels. You can also pin
  any overlay; pinned Parcels shows every parcel citywide, even zoomed out.
- **Metrics.** Net taxes per sq ft, land value per sq ft, the land value
  alignment index, plus three street and pavement measures for districts and
  area plans. Colors use the reversed magma ramp clipped at p2–p98, with a
  histogram legend.
- **Drill-down.** Click a parcel to open a drawer. *Open full view* gives tax
  history charts, year-over-year changes, and a comparison with nearby parcels,
  plus a small map for hopping to neighbors.
- **Condos.** Multi-parcel sites open as the *whole building* (summed values,
  summed history, a sortable unit table). The *Unit* toggle switches to one unit.
- **Compare.** Pin two features side by side, or build two groups (click, or
  Shift-drag a box) and compare their aggregates.
- **Search** by address (press `/`). Every view is a shareable URL, and old
  links from the Streamlit app still work.

## Develop

Node 26 (see `.node-version`; `fnm use` picks it up).

```sh
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # unit tests (vitest)
npm run typecheck
npm run build && npm run preview   # production build on :4173
```

### Layout

```
src/config/   metrics, overlays, palette, glossary
src/data/     web assets (hyparquet), DuckDB-WASM connection, queries, IndexedDB cache, EPSG:8193 projection
src/map/      basemap style, layers, color scale
src/app/      in-memory city/area data, map controller, detail loader
src/state/    store and URL codec
src/ui/       panel, legend, drawer, full parcel view, charts, compare, search
scripts/      build_basemap.py (restyles OpenFreeMap Positron), dev-assets.py (local web assets)
qa/           headless Playwright checks (smoke, drilldown, compare, mobile, perf)
tests/        unit tests
```

### Data notes

- Shapes come only from PMTiles (`tiles/manifest.json` in `stmsn-meta`). Numbers
  are joined onto them by `site_parcel_id` through MapLibre feature-state. Never
  select geometry from the lake in the browser.
- First paint reads the manifest's `assets`: geometry-free Parquet copies of
  the latest year of `fact_sites`, the overlay models (`fact_area_plans`,
  `fact_alder_districts`) and, on first search, `fact_parcels`, published by
  `stmsn_dbt`'s `export_web_asset` post-hook and keyed by model name. They hold
  every non-geometry column; `src/data/assets.ts` names the columns the app
  uses and hyparquet fetches only those with range requests (about 4 MB on a
  first visit), so first paint needs no DuckDB. An overlay finds its asset
  from its `table` in `src/config/overlays.ts`. Without `assets` in the
  manifest the app falls back to querying the lake, which is much slower on a
  cold visit (DuckDB-WASM read-ahead pulls geometry columns while scanning
  `fact_sites`).
- DuckDB starts on the first hover, click or search focus. Each drill-down is
  a few pruned queries against stmsn's `serving` tables, which are ordered for
  lookups (one or two row groups each): `serving.fact_parcels_by_site` for a
  site's parcels, `fact_parcels_yoy` by site, and tax history from
  `serving.fact_tax_roll_by_parcel`. If a serving table isn't in the catalog,
  queries fall back to `silver.fact_parcels` (by a bbox around the site's point)
  and `silver.fact_tax_roll`. "Nearby" is computed in memory from the site points.
- DECIMAL columns arrive unscaled, so cast them to `double`. BIGINT arrives as
  `BigInt`; `rows()` converts it.
- Parcel lookups filter on `x_coord`/`y_coord` (EPSG:8193, US feet), so
  DuckDB skips most row groups of the Hilbert-sorted `fact_parcels`.
- City data is cached in IndexedDB, keyed by the asset URL (or the catalog's
  ETag on the fallback), so repeat visits paint metrics in under a second.
- `@duckdb/duckdb-wasm` is pinned to `1.33.1-dev57.0`; newer builds fail to
  attach the catalog.

### QA

The QA scripts need Playwright for Python. They use a persistent profile in
`qa/.profile*` so routine runs hit the warm cache and avoid billed GCS egress.

```sh
python -u qa/smoke.py          # zoom levels, overlays, metrics, hover
python -u qa/drilldown.py      # drawer, full view, small map, condo, search
python -u qa/compare.py        # pair, groups, box select, district groups
python -u qa/mobile.py --width 390 --height 844
python -u qa/perf.py --url http://127.0.0.1:4173/ [--cold]   # budgets
```

Screenshots and perf reports land in `qa/out/`.

To test against web assets before `stmsn_dbt` publishes them (or when a model
gains columns: list them in `PENDING_COLUMNS`), build local copies and point the dev server at them:

```sh
~/stmsn-misc-viz/.venv/bin/python scripts/dev-assets.py   # reads the live catalog, writes public/dev-assets/
# then open http://127.0.0.1:5173/?manifest=/dev-assets/manifest.json  (dev builds only)
```

Every QA script takes the same URL via `--url`.

## Deploy

`.github/workflows/pages.yml` runs the unit tests and the production build
(`npm run build`, which typechecks first) on every push and pull request. A push
to `main` also publishes `dist/` to GitHub Pages at
<https://bnoffke.github.io/madison-tax-map/>. The site is static: data comes
from the public `stmsn-meta` and `stmsn-lake` buckets (CORS allows any origin),
so deploying the app never touches the data, and new data needs no deploy.
