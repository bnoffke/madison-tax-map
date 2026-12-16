"""Build src/map/basemap.json: a trimmed, restyled OpenFreeMap Positron style.

The app bundles this file instead of fetching a style at runtime, so the map
starts one round trip sooner. Re-run after changing the palette below:

    curl -s https://tiles.openfreemap.org/styles/positron -o /tmp/positron.json
    python3 scripts/build_basemap.py /tmp/positron.json

Only layers that help orientation in Madison are kept (land, water, parks,
roads, buildings, road/water labels). Colors draw on the city flag:
sky-blue water, white roads, near-black text, on a soft neutral land.
"""

import json
import sys
from pathlib import Path

SOURCE = "https://tiles.openfreemap.org/styles/positron"
OUT = Path(__file__).resolve().parent.parent / "src" / "map" / "basemap.json"

KEEP = [
    "background", "park", "water", "landuse_residential", "landcover_wood",
    "waterway", "building",
    "highway_path", "highway_minor", "highway_major_casing", "highway_major_inner",
    "highway_major_subtle", "highway_motorway_casing", "highway_motorway_inner",
    "highway_motorway_subtle", "railway", "railway_dashline",
    "highway_motorway_bridge_casing", "highway_motorway_bridge_inner",
    "waterway_line_label", "water_name_point_label", "water_name_line_label",
    "highway-name-path", "highway-name-minor", "highway-name-major",
    # No place labels (label_city, label_town, ...): neighborhood and city names
    # competed with the area-plan and district labels without helping.
]

LAND = "#f3f1ec"
PARK = "#e4eadf"
WOOD = "#dfe6db"
RESIDENTIAL = "#efede7"
WATER = "#bfe3f5"          # flag sky blue (#66CCFF) washed toward white
WATER_LINE = "#a9d8f0"
WATER_TEXT = "#2a6d94"
BUILDING = "#e7e4dd"
BUILDING_LINE = "#dcd8cf"
ROAD_CASING = "#dddad3"
ROAD = "#ffffff"
MINOR = "#e9e6e0"
TEXT = "#2b2d31"
TEXT_SOFT = "#6b6e74"
HALO = "#ffffff"

PAINT = {
    "background": {"background-color": LAND},
    "park": {"fill-color": PARK},
    "water": {"fill-color": WATER, "fill-antialias": True},
    "landuse_residential": {"fill-color": RESIDENTIAL},
    "landcover_wood": {"fill-color": WOOD},
    "waterway": {"line-color": WATER_LINE},
    "building": {"fill-color": BUILDING, "fill-outline-color": BUILDING_LINE},
}


def restyle(layer: dict) -> dict:
    lid = layer["id"]
    paint = layer.setdefault("paint", {})
    if lid in PAINT:
        paint.update(PAINT[lid])
    elif lid.endswith("_casing"):
        paint["line-color"] = ROAD_CASING
    elif lid.endswith("_inner"):
        paint["line-color"] = ROAD
    elif lid in ("highway_minor", "highway_path", "railway", "railway_dashline"):
        paint["line-color"] = MINOR if lid != "railway_dashline" else "#f7f6f2"
    elif lid.endswith("_subtle"):
        paint["line-color"] = "rgba(221,218,211,0.7)"
    if layer["type"] == "symbol":
        paint["text-halo-color"] = HALO
        paint["text-halo-width"] = 1.4
        paint.pop("text-halo-blur", None)
        if lid.startswith("water"):
            paint["text-color"] = WATER_TEXT
        elif lid.startswith("highway"):
            paint["text-color"] = TEXT_SOFT
        else:
            paint["text-color"] = TEXT
        layout = layer.setdefault("layout", {})
        if lid.startswith("label_"):
            layout["text-font"] = ["Noto Sans Bold"]
    return layer


def main() -> None:
    style = json.loads(Path(sys.argv[1]).read_text())
    by_id = {l["id"]: l for l in style["layers"]}
    missing = [k for k in KEEP if k not in by_id]
    if missing:
        raise SystemExit(f"layers missing upstream: {missing}")
    layers = [restyle(by_id[k]) for k in KEEP]
    # Our data layers go directly below this layer (first label layer).
    out = {
        "version": 8,
        "name": "madison-tax-map",
        "sources": {"openmaptiles": style["sources"]["openmaptiles"]},
        "glyphs": style["glyphs"],
        "sprite": style["sprite"],
        "layers": layers,
        "metadata": {"source": SOURCE, "data_before": "waterway_line_label"},
    }
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    print(f"wrote {OUT} ({len(layers)} layers)")


if __name__ == "__main__":
    main()
