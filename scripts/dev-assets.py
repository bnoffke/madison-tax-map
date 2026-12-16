"""Build local copies of the stmsn web assets for testing the app before they are published.

stmsn_dbt's export_web_asset post-hook writes the latest year of a model,
minus its GEOMETRY columns, as <model>.parquet during prod builds. This script
does the same read-only against the live public catalog, writes the files to
public/dev-assets/, and writes a dev manifest there that points at them.
Nothing is written to GCS.

    ~/stmsn-misc-viz/.venv/bin/python -I scripts/dev-assets.py
    npm run dev   ->  http://127.0.0.1:5173/?manifest=/dev-assets/manifest.json

Columns a model gains in stmsn_dbt before its next prod build can be emulated
in PENDING_COLUMNS. --probes also writes the drill-down layouts used for
byte-cost tests (serving.fact_tax_roll_by_parcel, site-ordered
fact_parcels_yoy). Reading the catalog bills some GCS egress.
"""

import argparse
import json
import urllib.request
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "dev-assets"
CATALOG = "https://storage.googleapis.com/stmsn-meta/catalog/stmsn.ducklake"
DATA = "https://storage.googleapis.com/stmsn-lake/"
MANIFEST = "https://storage.googleapis.com/stmsn-meta/tiles/manifest.json"

# model -> its year column (as in the export_web_asset post-hooks)
MODELS = {
    "silver.fact_sites": "parcel_year",
    "silver.fact_parcels": "parcel_year",
    "gold.fact_area_plans": "year_number",
    "gold.fact_alder_districts": "year_number",
}

# Columns added in stmsn_dbt that prod doesn't have until the next build.
PENDING_COLUMNS = {
    "silver.fact_sites": {
        "x_coord": "st_x(st_pointonsurface(geom))",
        "y_coord": "st_y(st_pointonsurface(geom))",
    },
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--probes", action="store_true")
    args = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute("install ducklake; load ducklake; install httpfs; load httpfs; install spatial; load spatial")
    con.execute(
        f"attach 'ducklake:{CATALOG}' as stmsn (read_only, data_path '{DATA}', override_data_path true)"
    )

    with urllib.request.urlopen(MANIFEST) as r:
        manifest = json.load(r)
    manifest["assets"] = {}
    for table, year_col in MODELS.items():
        schema, model = table.split(".")
        cols = con.execute(
            "select column_name, data_type from information_schema.columns "
            "where table_catalog = 'stmsn' and table_schema = ? and table_name = ? order by ordinal_position",
            [schema, model],
        ).fetchall()
        keep = [f'"{c}"' for c, d in cols if not d.upper().startswith("GEOMETRY")]
        present = {c for c, _ in cols}
        keep += [f"{expr} as {name}" for name, expr in PENDING_COLUMNS.get(table, {}).items() if name not in present]
        out = OUT / f"{model}.parquet"
        con.execute(f"""copy (
            select {', '.join(keep)} from stmsn.{table}
            where {year_col} = (select max({year_col}) from stmsn.{table})
        ) to '{out}' (format parquet, compression zstd, row_group_size 1000000,
                      kv_metadata {{year_column: '{year_col}'}})""")
        year = con.execute(f"select max({year_col}) from '{out}'").fetchone()[0]
        size = out.stat().st_size
        manifest["assets"][model] = {"url": f"/dev-assets/{model}.parquet", "year": year, "bytes": size, "built_at": "dev"}
        print(f"{model}: {size / 1e6:.2f} MB, year {year}, {len(keep)} columns")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2))

    if args.probes:
        con.execute(f"""copy (
            select parcel_id, tax_year,
                   assessed_value_land::double as assessed_value_land,
                   assessed_value_improvement::double as assessed_value_improvement,
                   total_assessed_value::double as total_assessed_value,
                   net_tax::double as net_tax, city_tax::double as city_tax, county_tax::double as county_tax,
                   school_tax::double as school_tax, matc_tax::double as matc_tax
            from stmsn.silver.fact_tax_roll where parcel_id is not null
            order by parcel_id, tax_year
        ) to '{OUT / 'probe_tax_roll_by_parcel.parquet'}' (format parquet, row_group_size 4096)""")
        con.execute(f"""copy (
            select * from stmsn.silver.fact_parcels_yoy
            where parcel_year = (select max(parcel_year) from stmsn.silver.fact_parcels_yoy)
            order by parcel_year, site_parcel_id, parcel_id
        ) to '{OUT / 'probe_parcels_yoy.parquet'}' (format parquet, row_group_size 8192)""")
        print("probes written")


if __name__ == "__main__":
    main()
