#!/usr/bin/env python3
"""
V5.0.1 Offline-First OSM Highway Geometry Enricher (Python 3 stdlib only).

Fetches real California motorway polylines from OpenStreetMap (Overpass API),
enriches each directed edge in data/roads/states/ca.json with real curved
geometry (preserving existing Dijkstra node/edge topology), recomputes true
polyline length_mi, and snaps Rest Areas onto the nearest matching highway edge.

Safe by design:
- Skips immediately (0s) if ca.json already has geometry_source == "osm_overpass"
  unless --force is passed.
- Uses atomic .tmp -> os.replace() writes.
- On network/API failure, keeps existing local files intact and exits 0 so
  start.command never blocks offline gameplay.
"""
import argparse
import datetime
import json
import math
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CA_JSON = os.path.join(ROOT, "data", "roads", "states", "ca.json")
RA_JSON = os.path.join(ROOT, "data", "roads", "rest_areas", "ca_rest_areas.json")
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

# California bounding box (south, west, north, east)
CA_BBOX = (32.45, -124.5, 42.05, -114.1)

# Normalize highway refs like "I 5", "I-5", "US 101", "CA 99", "SR-99"
def norm_ref(ref_str):
    s = ref_str.upper().replace("-", " ").replace(";", " ").strip()
    tokens = s.split()
    out = set()
    i = 0
    while i < len(tokens):
        if tokens[i] in ("I", "US", "CA", "SR") and i + 1 < len(tokens) and tokens[i + 1].isdigit():
            prefix = "SR" if tokens[i] == "CA" else tokens[i]
            out.add(f"{prefix}-{tokens[i + 1]}")
            i += 2
        else:
            t = tokens[i]
            if t.startswith("I") and t[1:].isdigit():
                out.add(f"I-{t[1:]}")
            elif t.startswith("CA") and t[2:].isdigit():
                out.add(f"SR-{t[2:]}")
            elif t.startswith("SR") and t[2:].isdigit():
                out.add(f"SR-{t[2:]}")
            elif t.startswith("US") and t[2:].isdigit():
                out.add(f"US-{t[2:]}")
            i += 1
    return out


def haversine_mi(lat1, lng1, lat2, lng2):
    r = 3958.7613
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def point_to_seg_dist_mi(lat, lng, a, b):
    # Local equirectangular projection for fast accurate distance
    cos_lat = math.cos(math.radians(lat))
    px, py = lng * cos_lat * 69.0, lat * 69.0
    ax, ay = a[1] * cos_lat * 69.0, a[0] * 69.0
    bx, by = b[1] * cos_lat * 69.0, b[0] * 69.0
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay), a
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    cx, cy = ax + t * dx, ay + t * dy
    clat = a[0] + t * (b[0] - a[0])
    clng = a[1] + t * (b[1] - a[1])
    return math.hypot(px - cx, py - cy), [round(clat, 5), round(clng, 5)]


def polyline_length_mi(coords):
    total = 0.0
    for i in range(len(coords) - 1):
        total += haversine_mi(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1])
    return total


def dp_simplify(coords, tol_deg=0.0035):
    if len(coords) <= 2:
        return coords
    # Iterative Douglas-Peucker
    keep = [False] * len(coords)
    keep[0] = keep[-1] = True
    stack = [(0, len(coords) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi <= lo + 1:
            continue
        ax, ay = coords[lo][1], coords[lo][0]
        bx, by = coords[hi][1], coords[hi][0]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy)
        best_d, best_i = -1.0, lo
        for i in range(lo + 1, hi):
            px, py = coords[i][1], coords[i][0]
            if norm == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                d = abs(dy * px - dx * py + bx * ay - by * ax) / norm
            if d > best_d:
                best_d, best_i = d, i
        if best_d > tol_deg:
            keep[best_i] = True
            stack.append((lo, best_i))
            stack.append((best_i, hi))
    return [c for c, k in zip(coords, keep) if k]


def fetch_overpass(timeout_sec):
    s, w, n, e = CA_BBOX
    query = f'[out:json][timeout:{timeout_sec}];(way["highway"="motorway"]["ref"]({s},{w},{n},{e}););out geom;'
    data = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for url in OVERPASS_URLS:
        try:
            print(f"[roads] Fetching CA motorway geometry from {url} ...")
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "TruckingSimulator/5.0"})
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as err:
            last_err = err
            print(f"[roads] Warning: {url} failed ({err})")
    raise RuntimeError(f"All Overpass endpoints failed: {last_err}")


def build_osm_points_by_hw(osm_json):
    by_hw = {}
    for el in osm_json.get("elements", []):
        if el.get("type") != "way":
            continue
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        refs = norm_ref(el.get("tags", {}).get("ref", ""))
        pts = [[round(p["lat"], 5), round(p["lon"], 5)] for p in geom]
        for r in refs:
            by_hw.setdefault(r, []).append(pts)
    return by_hw


def enrich_edge_coords(a, b, hw_ways):
    """Collect real OSM way points inside the segment corridor and order them from a -> b."""
    if not hw_ways:
        return None
    seg_mi = max(0.5, haversine_mi(a[0], a[1], b[0], b[1]))
    pad_deg = max(0.08, (seg_mi / 69.0) * 0.45)
    min_lat, max_lat = min(a[0], b[0]) - pad_deg, max(a[0], b[0]) + pad_deg
    min_lng, max_lng = min(a[1], b[1]) - pad_deg, max(a[1], b[1]) + pad_deg

    # Direction vector a -> b
    dx, dy = b[1] - a[1], b[0] - a[0]
    denom = dx * dx + dy * dy
    if denom == 0:
        return None

    candidates = []
    for pts in hw_ways:
        # Quick bbox reject on first/last/mid point
        mid = pts[len(pts) // 2]
        if not (min_lat <= mid[0] <= max_lat and min_lng <= mid[1] <= max_lng):
            continue
        for p in pts[::2]:
            t = ((p[1] - a[1]) * dx + (p[0] - a[0]) * dy) / denom
            if -0.05 <= t <= 1.05:
                d, _ = point_to_seg_dist_mi(p[0], p[1], a, b)
                if d <= max(3.5, seg_mi * 0.35):
                    candidates.append((t, p))

    if len(candidates) < 2:
        return None

    candidates.sort(key=lambda x: x[0])
    # Bucket into ~20 bins along t to keep a single smooth centerline instead of both carriageways
    bins = 18
    buckets = [[] for _ in range(bins)]
    for t, p in candidates:
        idx = max(0, min(bins - 1, int(t * bins)))
        buckets[idx].append(p)

    ordered = [a]
    for bkt in buckets:
        if not bkt:
            continue
        lat_avg = sum(p[0] for p in bkt) / len(bkt)
        lng_avg = sum(p[1] for p in bkt) / len(bkt)
        ordered.append([round(lat_avg, 5), round(lng_avg, 5)])
    ordered.append(b)
    return dp_simplify(ordered, tol_deg=0.0025)


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description="Fetch real California OSM motorway geometry for Trucking Simulator.")
    ap.add_argument("--force", action="store_true", help="Re-fetch even if ca.json already uses osm_overpass geometry.")
    ap.add_argument("--timeout", type=int, default=45, help="Overpass HTTP timeout in seconds (default: 45).")
    ap.add_argument("--skip-snap", action="store_true", help="Skip snapping rest areas onto enriched highway segments.")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[roads] Missing {CA_JSON}; skipping OSM enrichment.")
        return 0

    with open(CA_JSON, "r", encoding="utf-8") as f:
        ca_data = json.load(f)

    if ca_data.get("geometry_source") == "osm_overpass" and not args.force:
        print("[roads] CA highway geometry already enriched from OSM (use --refresh-roads or --force to re-fetch).")
        return 0

    try:
        osm_json = fetch_overpass(args.timeout)
    except Exception as err:
        print(f"[roads] Offline/API fallback: keeping existing local road graph ({err}).")
        return 0

    by_hw = build_osm_points_by_hw(osm_json)
    print(f"[roads] Indexed {sum(len(v) for v in by_hw.values())} OSM motorway ways across {len(by_hw)} highway refs.")

    enriched = 0
    for edge in ca_data.get("edges", []):
        coords = edge.get("coords") or []
        if len(coords) < 2:
            continue
        hw_ways = by_hw.get(edge.get("highway"), [])
        curved = enrich_edge_coords(coords[0], coords[-1], hw_ways)
        if curved and len(curved) >= 2:
            edge["coords"] = curved
            edge["length_mi"] = round(max(0.5, polyline_length_mi(curved)), 2)
            enriched += 1

    today = datetime.date.today().isoformat()
    ca_data["geometry_source"] = "osm_overpass"
    ca_data["collected_at"] = today
    atomic_write_json(CA_JSON, ca_data)
    print(f"[roads] Enriched {enriched}/{len(ca_data.get('edges', []))} directed edges -> {CA_JSON}")

    if not args.skip_snap and os.path.isfile(RA_JSON):
        with open(RA_JSON, "r", encoding="utf-8") as f:
            ra_data = json.load(f)
        snapped = 0
        for ra in ra_data.get("rest_areas", []):
            hw = ra.get("highway")
            best_d, best_pt, best_edge = 1e9, None, None
            for edge in ca_data.get("edges", []):
                if edge.get("highway") != hw:
                    continue
                pts = edge.get("coords") or []
                for i in range(len(pts) - 1):
                    d, pt = point_to_seg_dist_mi(ra["lat"], ra["lng"], pts[i], pts[i + 1])
                    if d < best_d:
                        best_d, best_pt, best_edge = d, pt, edge["id"]
            if best_pt and best_d <= 6.0:
                ra["raw_lat"], ra["raw_lng"] = ra.get("raw_lat", ra["lat"]), ra.get("raw_lng", ra["lng"])
                ra["lat"], ra["lng"] = best_pt[0], best_pt[1]
                ra["snapped_edge_id"] = best_edge
                ra["distance_off_road_mi"] = round(best_d, 2)
                snapped += 1
        ra_data["geometry_source"] = "osm_overpass_snapped"
        ra_data["collected_at"] = today
        atomic_write_json(RA_JSON, ra_data)
        print(f"[roads] Snapped {snapped}/{len(ra_data.get('rest_areas', []))} rest areas onto real highway edges.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
