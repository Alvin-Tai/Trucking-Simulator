#!/usr/bin/env python3
"""
V5.4.0 Official Caltrans SHN_Lines GIS Highway Geometry Builder (Python 3 stdlib).

Replaces the legacy "anchor + OSRM navigation" pipeline with official vector
centerlines from Caltrans State Highway Network (SHN_Lines FeatureServer):
  https://caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/SHN_Lines/FeatureServer/0

Why this permanently fixes interchange glitches:
- Zero OSRM turn-by-turn street detours, zero ramp U-turn triangles, zero Overpass 429.
- Keeps every existing node ID, edge ID, direction, terminal connector, border node,
  and rest-area link 100% intact for Dijkstra, live traffic, and roadwork closures.
- Stamps geometry_source = "caltrans_shn_gis_v1" so future start.command launches
  skip in 0s unless --force is passed.
"""
import argparse
import datetime
import json
import math
import os
import sys
import urllib.parse
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CA_JSON = os.path.join(ROOT, "data", "roads", "states", "ca.json")
SHN_QUERY_URL = (
    "https://caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/SHN_Lines/FeatureServer/0/query"
)
GIS_SOURCE_TAG = "caltrans_shn_gis_v1"


def haversine_mi(lat1, lng1, lat2, lng2):
    r = 3958.7613
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def polyline_length_mi(coords):
    return sum(
        haversine_mi(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        for i in range(1, len(coords))
    )


def dp_simplify(coords, tol_deg=0.0005):
    if len(coords) <= 2:
        return coords
    stack = [(0, len(coords) - 1)]
    keep = {0, len(coords) - 1}
    while stack:
        a_idx, b_idx = stack.pop()
        if b_idx <= a_idx + 1:
            continue
        ax, ay = coords[a_idx][1], coords[a_idx][0]
        bx, by = coords[b_idx][1], coords[b_idx][0]
        dx, dy = bx - ax, by - ay
        denom = dx * dx + dy * dy
        max_d = -1.0
        far_idx = a_idx
        for i in range(a_idx + 1, b_idx):
            px, py = coords[i][1], coords[i][0]
            if denom == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
                d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > max_d:
                max_d = d
                far_idx = i
        if max_d > tol_deg:
            keep.add(far_idx)
            stack.append((a_idx, far_idx))
            stack.append((far_idx, b_idx))
    return [coords[i] for i in sorted(keep)]


def parse_route_num(hw_label):
    """'I-5' -> 5, 'SR-91' -> 91, 'US-101' -> 101."""
    digits = "".join(ch for ch in str(hw_label) if ch.isdigit())
    return int(digits) if digits else None


def fetch_caltrans_route(route_num, timeout_sec):
    params = urllib.parse.urlencode({
        "where": f"Route={route_num}",
        "outFields": "Route,Direction,AlignCode,County",
        "outSR": "4326",
        "returnGeometry": "true",
        "f": "geojson",
        "resultRecordCount": "2000",
    })
    url = f"{SHN_QUERY_URL}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "TruckingSimulator/5.4.0"})
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        return json.loads(resp.read().decode("utf-8"))


def extract_segments(geojson_obj):
    """Extract clean [lat, lng] line segments from Caltrans SHN GeoJSON."""
    segs = []
    for feat in geojson_obj.get("features", []):
        geom = feat.get("geometry") or {}
        gtype = geom.get("type")
        coords = geom.get("coordinates") or []
        if gtype == "LineString" and len(coords) >= 2:
            segs.append([[round(lat, 5), round(lon, 5)] for lon, lat in coords])
        elif gtype == "MultiLineString":
            for part in coords:
                if len(part) >= 2:
                    segs.append([[round(lat, 5), round(lon, 5)] for lon, lat in part])
    return segs


def find_nearest_vertex(segs, lat, lng, max_mi=3.0):
    best_d = 1e9
    best_info = None
    for si, seg in enumerate(segs):
        for vi, pt in enumerate(seg):
            d = haversine_mi(lat, lng, pt[0], pt[1])
            if d < best_d:
                best_d = d
                best_info = (si, vi, pt)
    if best_info and best_d <= max_mi:
        return best_info[0], best_info[1], best_d
    return None


def stitch_shortest_chain(segs, start_lat, start_lng, end_lat, end_lng):
    """
    Build a smooth path along official Caltrans SHN segments between two anchors
    using greedy segment adjacency (endpoint snap tolerance ~0.25 mi).
    Returns None if no clean chain exists so caller safely preserves existing coords.
    """
    start_hit = find_nearest_vertex(segs, start_lat, start_lng)
    end_hit = find_nearest_vertex(segs, end_lat, end_lng)
    if not start_hit or not end_hit:
        return None
    s_si, s_vi, _ = start_hit
    e_si, e_vi, _ = end_hit

    if s_si == e_si:
        seg = segs[s_si]
        lo, hi = min(s_vi, e_vi), max(s_vi, e_vi)
        sub = seg[lo : hi + 1]
        if s_vi > e_vi:
            sub = list(reversed(sub))
        return sub if len(sub) >= 2 else None

    # Build lightweight spatial adjacency between segment endpoints (0.35 mi snap)
    direct_mi = haversine_mi(start_lat, start_lng, end_lat, end_lng)
    max_chain_mi = max(8.0, direct_mi * 1.9)

    # Start BFS/Dijkstra over segment graph using segment endpoints
    import heapq
    pq = []
    visited = {}
    # Seed both orientations from start segment
    for forward in (True, False):
        seg = segs[s_si]
        part = seg[s_vi:] if forward else list(reversed(seg[: s_vi + 1]))
        if not part:
            continue
        length = polyline_length_mi(part)
        if length <= max_chain_mi:
            heapq.heappush(pq, (length, s_si, forward, part))

    while pq:
        cost, cur_si, cur_fwd, path = heapq.heappop(pq)
        if cost > max_chain_mi:
            break
        key = (cur_si, cur_fwd)
        if visited.get(key, 1e9) <= cost:
            continue
        visited[key] = cost

        tail = path[-1]
        if cur_si == e_si:
            return path
        if haversine_mi(tail[0], tail[1], end_lat, end_lng) <= 0.4:
            return path

        for nxt_si, seg in enumerate(segs):
            if nxt_si == cur_si:
                continue
            d_head = haversine_mi(tail[0], tail[1], seg[0][0], seg[0][1])
            d_tail = haversine_mi(tail[0], tail[1], seg[-1][0], seg[-1][1])
            if d_head <= 0.35:
                if nxt_si == e_si:
                    return path + seg[: e_vi + 1]
                n_cost = cost + polyline_length_mi(seg)
                if n_cost <= max_chain_mi and visited.get((nxt_si, True), 1e9) > n_cost:
                    heapq.heappush(pq, (n_cost, nxt_si, True, path + seg[1:]))
            if d_tail <= 0.35:
                rev = list(reversed(seg))
                if nxt_si == e_si:
                    end_idx = len(seg) - 1 - e_vi
                    return path + rev[: end_idx + 1]
                n_cost = cost + polyline_length_mi(rev)
                if n_cost <= max_chain_mi and visited.get((nxt_si, False), 1e9) > n_cost:
                    heapq.heappush(pq, (n_cost, nxt_si, False, path + rev[1:]))

    return None


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description="Build CA highway geometry directly from official Caltrans SHN_Lines GIS.")
    ap.add_argument("--force", action="store_true", help="Re-fetch official Caltrans GIS geometry even if already built.")
    ap.add_argument("--timeout", type=int, default=25, help="Per-route request timeout in seconds (default: 25).")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[gis] Missing {CA_JSON}; skipping.", flush=True)
        return 0

    ca = json.load(open(CA_JSON, "r", encoding="utf-8"))
    if ca.get("geometry_source") == GIS_SOURCE_TAG and not args.force:
        print("[gis] Official Caltrans SHN_Lines geometry already loaded (skipping).", flush=True)
        return 0

    by_hw = defaultdict(list)
    for e in ca.get("edges", []):
        by_hw[e["highway"]].append(e)

    updated_edges = 0
    total_edges = len(ca.get("edges", []))
    failed_routes = []

    print(f"[gis] Fetching official Caltrans SHN_Lines centerlines for {len(by_hw)} highways ...", flush=True)
    for hw in sorted(by_hw.keys()):
        rnum = parse_route_num(hw)
        if rnum is None:
            continue
        edges = by_hw[hw]
        print(f"[gis]   {hw} (Route={rnum}, {len(edges)} edges) ... ", end="", flush=True)
        try:
            gj = fetch_caltrans_route(rnum, args.timeout)
            segs = extract_segments(gj)
            if not segs:
                print("NO FEATURES (kept existing)", flush=True)
                continue
            hw_ok = 0
            for e in edges:
                old_coords = e.get("coords") or []
                if len(old_coords) < 2:
                    continue
                s_pt, e_pt = old_coords[0], old_coords[-1]
                chain = stitch_shortest_chain(segs, s_pt[0], s_pt[1], e_pt[0], e_pt[1])
                if chain and len(chain) >= 2:
                    simp = dp_simplify(chain, tol_deg=0.0005)
                    new_len = polyline_length_mi(simp)
                    old_len = float(e.get("length_mi") or new_len)
                    # Safety guard against bad match
                    if old_len <= 0 or (0.6 <= new_len / old_len <= 1.45):
                        e["coords"] = simp
                        e["length_mi"] = round(new_len, 2)
                        hw_ok += 1
                        updated_edges += 1
            print(f"OK ({hw_ok}/{len(edges)} edges updated from Caltrans GIS)", flush=True)
        except Exception as err:
            failed_routes.append((hw, str(err)))
            print(f"FAIL ({err}) — kept existing", flush=True)

    if updated_edges > 0 and not failed_routes:
        ca["geometry_source"] = GIS_SOURCE_TAG
        ca["geometry_updated_at"] = datetime.date.today().isoformat()
        atomic_write_json(CA_JSON, ca)
        print(f"[gis] Done! Updated {updated_edges}/{total_edges} edges cleanly from official Caltrans SHN_Lines.", flush=True)
    elif updated_edges > 0:
        ca["geometry_source"] = f"{GIS_SOURCE_TAG}_partial"
        ca["geometry_updated_at"] = datetime.date.today().isoformat()
        atomic_write_json(CA_JSON, ca)
        print(f"[gis] Partial update: {updated_edges}/{total_edges} edges updated ({len(failed_routes)} routes kept existing).", flush=True)
    else:
        print("[gis] Offline or Caltrans GIS unreachable; kept existing local road graph intact.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
