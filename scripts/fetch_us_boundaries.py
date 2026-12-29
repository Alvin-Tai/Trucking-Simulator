#!/usr/bin/env python3
"""
V5.1.1 Offline-First High-Accuracy US Lower-48 State Boundaries Fetcher (Python 3 stdlib).

Replaces the coarse low-poly data/us_lower48.geojson with official US Census
5m (fallback 20m) contiguous state boundaries so California's coastline, Lake Tahoe,
Colorado River border, and US-Mexico border align accurately with OSM tiles.

Safe by design:
- Skips in 0s once data/us_lower48.geojson already carries boundary_source="us_census_*".
- Atomic .tmp -> os.replace() writes.
- Exits 0 on network/API failure so start.command never blocks offline gameplay.
"""
import argparse
import datetime
import json
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GEOJSON = os.path.join(ROOT, "data", "us_lower48.geojson")

BOUNDARY_URLS = [
    ("us_census_5m", "https://eric.clst.org/assets/wiki/uploads/Stuff/gz_2010_us_040_00_5m.json"),
    ("us_census_20m", "https://eric.clst.org/assets/wiki/uploads/Stuff/gz_2010_us_040_00_20m.json"),
]
EXCLUDED_STATES = {"Alaska", "Hawaii", "Puerto Rico"}
ACTIVE_STATES = {"California"}


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(tmp, path)


def round_coords(obj, decimals=4):
    if isinstance(obj, list):
        if len(obj) == 2 and isinstance(obj[0], (int, float)) and isinstance(obj[1], (int, float)):
            return [round(obj[0], decimals), round(obj[1], decimals)]
        return [round_coords(x, decimals) for x in obj]
    return obj


def main():
    ap = argparse.ArgumentParser(description="Fetch official US Census state boundaries for Trucking Simulator.")
    ap.add_argument("--force", action="store_true", help="Re-fetch even if already using US Census boundaries.")
    ap.add_argument("--timeout", type=int, default=30, help="HTTP timeout in seconds (default: 30).")
    args = ap.parse_args()

    if os.path.isfile(OUT_GEOJSON) and not args.force:
        try:
            existing = json.load(open(OUT_GEOJSON, "r", encoding="utf-8"))
            if str(existing.get("boundary_source", "")).startswith("us_census_"):
                print("[boundaries] Lower-48 state boundaries already enriched from US Census (skipping).", flush=True)
                return 0
        except Exception:
            pass

    data = None
    src_name = None
    last_err = None
    for name, url in BOUNDARY_URLS:
        try:
            print(f"[boundaries] Fetching {name} state boundaries ...", flush=True)
            req = urllib.request.Request(url, headers={"User-Agent": "TruckingSimulator/5.1.1"})
            with urllib.request.urlopen(req, timeout=args.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                src_name = name
                break
        except Exception as err:
            last_err = err
            print(f"[boundaries] Warning: {name} failed ({err})", flush=True)

    if not data or "features" not in data:
        print(f"[boundaries] Offline/API fallback: keeping existing {OUT_GEOJSON} ({last_err}).", flush=True)
        return 0

    kept = []
    for feat in data.get("features", []):
        props = feat.get("properties") or {}
        st_name = props.get("NAME", "")
        if not st_name or st_name in EXCLUDED_STATES:
            continue
        geom = feat.get("geometry")
        if not geom:
            continue
        kept.append({
            "type": "Feature",
            "properties": {
                "name": st_name,
                "kind": "active_state" if st_name in ACTIVE_STATES else "inactive_state",
            },
            "geometry": {
                "type": geom.get("type"),
                "coordinates": round_coords(geom.get("coordinates", []), 4),
            },
        })

    out = {
        "type": "FeatureCollection",
        "boundary_source": src_name,
        "collected_at": datetime.date.today().isoformat(),
        "features": kept,
    }
    atomic_write_json(OUT_GEOJSON, out)
    kb = round(os.path.getsize(OUT_GEOJSON) / 1024.0, 1)
    print(f"[boundaries] Saved {len(kept)} contiguous US state polygons ({src_name}, {kb} KB) -> {OUT_GEOJSON}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
