#!/usr/bin/env python3
"""
V5.0.2 Offline-First Highway Geometry Enricher (OSRM / OpenStreetMap, Python 3 stdlib only).

Replaces the slow statewide Overpass query with fast, exact corridor routing
against OSRM (OpenStreetMap road network):
- Each of the 30 California highways in data/roads/states/ca.json is a single
  ordered chain of nodes.
- Routes each chain in chunks (max 25 waypoints) using OSRM `steps=true`,
  extracts the exact per-segment [lat, lng] centerline polyline, simplifies via
  Douglas-Peucker, updates directed + reverse edge geometry & true length_mi,
  and snaps all Rest Areas onto the nearest matching highway edge.

Safe by design:
- Prints live flushed progress per highway so it never looks hung.
- Only stamps geometry_source = "osm_osrm" if >= 50% of edges were enriched.
- Skips in 0s on future startups once enriched unless --force is passed.
- Uses atomic .tmp -> os.replace() writes and exits 0 on offline/API failures
  so start.command never blocks offline gameplay.
"""
import argparse
import datetime
import json
import math
import os
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CA_JSON = os.path.join(ROOT, "data", "roads", "states", "ca.json")
RA_JSON = os.path.join(ROOT, "data", "roads", "rest_areas", "ca_rest_areas.json")

OSRM_BASE_URLS = [
    "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car",
]
MAX_WAYPOINTS_PER_REQ = 25
ENRICHED_SOURCES = {"osm_osrm"}


def haversine_mi(lat1, lng1, lat2, lng2):
    r = 3958.7613
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def point_to_seg_dist_mi(lat, lng, a, b):
    cos_lat = math.cos(math.radians(lat))
    px, py = lng * cos_lat * 69.0, lat * 69.0
    ax, ay = a[1] * cos_lat * 69.0, a[0] * 69.0
    bx, by = b[1] * cos_lat * 69.0, b[0] * 69.0
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay), [round(a[0], 5), round(a[1], 5)]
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


def dp_simplify(coords, tol_deg=0.0012):
    if len(coords) <= 2:
        return coords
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


def build_highway_chains(ca_data):
    """Group undirected edges by highway into ordered node chains."""
    by_hw = defaultdict(list)
    seen = set()
    for e in ca_data.get("edges", []):
        a, b = e["from"], e["to"]
        key = (min(a, b), max(a, b), e["highway"])
        if key in seen:
            continue
        seen.add(key)
        by_hw[e["highway"]].append((a, b))

    chains = []
    for hw, elist in sorted(by_hw.items(), key=lambda x: -len(x[1])):
        adj = defaultdict(list)
        for a, b in elist:
            adj[a].append(b)
            adj[b].append(a)
        visited = set()
        for start in sorted(adj.keys(), key=lambda nid: len(adj[nid])):
            if start in visited:
                continue
            # Walk chain from an endpoint if possible
            if len(adj[start]) > 1:
                # Find any unvisited endpoint in this component first
                comp_nodes = []
                stack = [start]
                comp_seen = {start}
                while stack:
                    cur = stack.pop()
                    comp_nodes.append(cur)
                    for nb in adj[cur]:
                        if nb not in comp_seen:
                            comp_seen.add(nb)
                            stack.append(nb)
                ends = [n for n in comp_nodes if len(adj[n]) == 1]
                cur = ends[0] if ends else start
            else:
                cur = start

            order = [cur]
            visited.add(cur)
            prev = None
            while True:
                nxt = None
                for nb in adj[cur]:
                    if nb != prev and nb not in visited:
                        nxt = nb
                        break
                if nxt is None:
                    break
                order.append(nxt)
                visited.add(nxt)
                prev, cur = cur, nxt
            if len(order) >= 2:
                chains.append((hw, order))
    return chains


def fetch_osrm_chunk(coords_lonlat, timeout_sec):
    coord_str = ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in coords_lonlat)
    last_err = None
    for base in OSRM_BASE_URLS:
        url = f"{base}/route/v1/driving/{coord_str}?overview=false&steps=true&geometries=geojson"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TruckingSimulator/5.0.2"})
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("code") == "Ok" and data.get("routes"):
                    return data["routes"][0].get("legs", [])
                last_err = RuntimeError(f"OSRM code={data.get('code')}")
        except Exception as err:
            last_err = err
    raise RuntimeError(f"All OSRM endpoints failed: {last_err}")


def extract_leg_latlng(leg):
    pts = []
    for step in leg.get("steps", []):
        geom = step.get("geometry") or {}
        for lon, lat in geom.get("coordinates", []):
            pt = [round(lat, 5), round(lon, 5)]
            if not pts or pts[-1] != pt:
                pts.append(pt)
    return pts


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description="Fetch real California OSM highway geometry via OSRM for Trucking Simulator.")
    ap.add_argument("--force", action="store_true", help="Re-fetch even if ca.json already uses osm_osrm geometry.")
    ap.add_argument("--timeout", type=int, default=20, help="Per-request HTTP timeout in seconds (default: 20).")
    ap.add_argument("--skip-snap", action="store_true", help="Skip snapping rest areas onto enriched highway segments.")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[roads] Missing {CA_JSON}; skipping enrichment.", flush=True)
        return 0

    with open(CA_JSON, "r", encoding="utf-8") as f:
        ca_data = json.load(f)

    if ca_data.get("geometry_source") in ENRICHED_SOURCES and not args.force:
        print("[roads] CA highway geometry already enriched from OSM/OSRM (use --refresh-roads or --force to re-fetch).", flush=True)
        return 0

    nodes = {n["id"]: n for n in ca_data.get("nodes", [])}
    edge_lookup = {}
    for e in ca_data.get("edges", []):
        edge_lookup[(e["from"], e["to"], e["highway"])] = e

    chains = build_highway_chains(ca_data)
    print(f"[roads] Fetching real road curves for {len(chains)} CA highway corridors via OSRM ...", flush=True)

    enriched = 0
    failed_corridors = 0
    t0 = time.time()

    for idx, (hw, order) in enumerate(chains, 1):
        seg_total = len(order) - 1
        hw_enriched = 0
        print(f"[roads] [{idx}/{len(chains)}] {hw} ({seg_total} segs) ... ", end="", flush=True)
        try:
            # Chunk long chains with 1-node overlap so every leg maps cleanly to (u, v)
            pos = 0
            while pos < len(order) - 1:
                end = min(len(order), pos + MAX_WAYPOINTS_PER_REQ)
                sub = order[pos:end]
                pts = [(nodes[nid]["lat"], nodes[nid]["lng"]) for nid in sub]
                legs = fetch_osrm_chunk(pts, args.timeout)
                if len(legs) != len(sub) - 1:
                    raise RuntimeError(f"Expected {len(sub) - 1} legs, got {len(legs)}")
                for i, leg in enumerate(legs):
                    u, v = sub[i], sub[i + 1]
                    raw_coords = extract_leg_latlng(leg)
                    if len(raw_coords) < 2:
                        continue
                    simp = dp_simplify(raw_coords, tol_deg=0.0012)
                    dist_m = leg.get("distance")
                    seg_mi = round(max(0.5, (dist_m / 1609.344) if dist_m else polyline_length_mi(simp)), 2)

                    fwd = edge_lookup.get((u, v, hw))
                    if fwd is not None:
                        fwd["coords"] = simp
                        fwd["length_mi"] = seg_mi
                        enriched += 1
                        hw_enriched += 1
                    rev = edge_lookup.get((v, u, hw))
                    if rev is not None:
                        rev["coords"] = list(reversed(simp))
                        rev["length_mi"] = seg_mi
                        enriched += 1
                pos = end - 1
                if pos < len(order) - 1:
                    time.sleep(0.15)
            print(f"OK ({hw_enriched}/{seg_total})", flush=True)
        except Exception as err:
            failed_corridors += 1
            print(f"FAILED ({err})", flush=True)
            if "CERTIFICATE_VERIFY_FAILED" in str(err):
                print("[roads] macOS Python SSL cert error detected. Run: /Applications/Python\\ 3.*/Install\\ Certificates.command", flush=True)
                break
        time.sleep(0.15)

    total_edges = len(ca_data.get("edges", []))
    elapsed = round(time.time() - t0, 1)

    if enriched == 0:
        print(f"[roads] No edges enriched ({elapsed}s). Keeping existing local road graph unchanged.", flush=True)
        return 0

    today = datetime.date.today().isoformat()
    if enriched >= total_edges * 0.5:
        ca_data["geometry_source"] = "osm_osrm"
    else:
        ca_data["geometry_source"] = "osm_osrm_partial"
    ca_data["collected_at"] = today
    ca_data["enriched_edges"] = enriched
    ca_data["total_edges"] = total_edges
    atomic_write_json(CA_JSON, ca_data)
    print(f"[roads] Enriched {enriched}/{total_edges} directed edges in {elapsed}s -> {CA_JSON}", flush=True)

    if not args.skip_snap and os.path.isfile(RA_JSON):
        with open(RA_JSON, "r", encoding="utf-8") as f:
            ra_data = json.load(f)
        snapped = 0
        for ra in ra_data.get("rest_areas", []):
            hw = ra.get("highway")
            raw_lat = ra.get("raw_lat", ra["lat"])
            raw_lng = ra.get("raw_lng", ra["lng"])
            best_d, best_pt, best_edge = 1e9, None, None
            for edge in ca_data.get("edges", []):
                if edge.get("highway") != hw:
                    continue
                pts = edge.get("coords") or []
                for i in range(len(pts) - 1):
                    d, pt = point_to_seg_dist_mi(raw_lat, raw_lng, pts[i], pts[i + 1])
                    if d < best_d:
                        best_d, best_pt, best_edge = d, pt, edge["id"]
            if best_pt and best_d <= 6.0:
                ra["raw_lat"], ra["raw_lng"] = raw_lat, raw_lng
                ra["lat"], ra["lng"] = best_pt[0], best_pt[1]
                ra["snapped_edge_id"] = best_edge
                ra["distance_off_road_mi"] = round(best_d, 2)
                snapped += 1
        ra_data["geometry_source"] = "osm_osrm_snapped"
        ra_data["collected_at"] = today
        atomic_write_json(RA_JSON, ra_data)
        print(f"[roads] Snapped {snapped}/{len(ra_data.get('rest_areas', []))} rest areas onto real highway edges.", flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main())
