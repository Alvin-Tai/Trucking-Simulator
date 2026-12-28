#!/usr/bin/env python3
"""
V5.0.3 Realistic Highway Geometry Builder (OSRM Anchor-Only -> 15 mi Reslice).

Why V5.0.3 fixes detours & U-turn triangles:
- Earlier versions forced OSRM to visit synthetic straight-line midpoint nodes
  ("MP+") that fell miles off curved desert/mountain highways (causing detours
  onto dirt roads and desert U-turn triangles).
- V5.0.3 strips all synthetic MP+ nodes first, routes strictly between the 78
  real highway junction/interchange anchors (1 request per highway corridor,
  30 requests total), keeps the exact real centerline curve, and re-slices each
  curved polyline into true ~15.0 mi directed segments (NB/SB or EB/WB) with
  every intermediate node placed dead-center on the real highway.
- Finally snaps all 20 Rest Areas onto the nearest matching real highway edge.

Safe by design:
- Skips in 0s once geometry_source == "osm_osrm_anchors" unless --force is passed.
- Only writes ca.json when >= 50% of anchor spans succeed.
- Uses atomic .tmp -> os.replace() writes and exits 0 on offline/API failures.
"""
import argparse
import datetime
import json
import math
import os
import sys
import time
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CA_JSON = os.path.join(ROOT, "data", "roads", "states", "ca.json")
RA_JSON = os.path.join(ROOT, "data", "roads", "rest_areas", "ca_rest_areas.json")

OSRM_BASE_URLS = [
    "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car",
]
TARGET_SEG_MI = 15.0
MAX_WAYPOINTS_PER_REQ = 25
ENRICHED_SOURCES = {"osm_osrm_anchors"}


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


def dp_simplify(coords, tol_deg=0.0008):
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


def is_synthetic_node(node):
    return " MP+" in node.get("name", "")


def build_anchor_chains(ca_data):
    """Collapse synthetic MP+ nodes and return 30 pure real-anchor chains."""
    nodes = {n["id"]: n for n in ca_data.get("nodes", [])}
    seen_undir = set()
    by_hw = defaultdict(list)
    edge_meta = {}

    for e in ca_data.get("edges", []):
        a, b, hw = e["from"], e["to"], e["highway"]
        edge_meta[(a, b, hw)] = e
        key = (min(a, b), max(a, b), hw)
        if key in seen_undir:
            continue
        seen_undir.add(key)
        by_hw[hw].append((a, b))

    # Build anchor-to-anchor spans per highway
    chains = []
    span_meta = {}  # (hw, a, b) -> (fwd_dir, rev_dir, area_type, base_speed_mph, fallback_coords)
    for hw, elist in sorted(by_hw.items(), key=lambda x: -len(x[1])):
        adj = defaultdict(list)
        for a, b in elist:
            adj[a].append(b)
            adj[b].append(a)
        anchors = [nid for nid in adj if not is_synthetic_node(nodes[nid])]
        anchor_adj = defaultdict(list)
        visited_seg = set()

        for start in anchors:
            for nxt in adj[start]:
                ek = (min(start, nxt), max(start, nxt))
                if ek in visited_seg:
                    continue
                visited_seg.add(ek)
                first_edge = edge_meta.get((start, nxt, hw)) or edge_meta.get((nxt, start, hw))
                fwd_dir = first_edge["direction"] if first_edge and first_edge["from"] == start else ("EB" if hw.startswith(("I-8", "I-10", "I-40", "US-50", "SR-4", "SR-46", "SR-58", "SR-60", "SR-91", "SR-152", "SR-905", "I-105", "I-205", "I-210", "I-580")) else "SB")
                rev_edge = edge_meta.get((nxt, start, hw))
                rev_dir = rev_edge["direction"] if rev_edge else ("WB" if fwd_dir == "EB" else ("EB" if fwd_dir == "WB" else ("NB" if fwd_dir == "SB" else "SB")))

                cur = nxt
                prev = start
                while is_synthetic_node(nodes[cur]):
                    found = False
                    for nb in adj[cur]:
                        if nb != prev:
                            visited_seg.add((min(cur, nb), max(cur, nb)))
                            prev, cur = cur, nb
                            found = True
                            break
                    if not found:
                        break
                end = cur
                anchor_adj[start].append(end)
                anchor_adj[end].append(start)
                # Preserve exact original direction labels
                fwd_e = edge_meta.get((start, nxt, hw))
                rev_e = edge_meta.get((nxt, start, hw))
                f_dir = fwd_e["direction"] if fwd_e else fwd_dir
                r_dir = rev_e["direction"] if rev_e else rev_dir
                area = first_edge.get("area_type", "rural") if first_edge else "rural"
                speed = first_edge.get("base_speed_mph", 55) if first_edge else 55
                fb = [[nodes[start]["lat"], nodes[start]["lng"]], [nodes[end]["lat"], nodes[end]["lng"]]]
                span_meta[(hw, start, end)] = (f_dir, r_dir, area, speed, fb)
                span_meta[(hw, end, start)] = (r_dir, f_dir, area, speed, list(reversed(fb)))

        # Walk anchor chain from endpoint
        visited_a = set()
        for start in sorted(anchor_adj.keys(), key=lambda nid: len(anchor_adj[nid])):
            if start in visited_a:
                continue
            # Prefer a true degree-1 endpoint in this component
            comp = []
            stack = [start]
            cseen = {start}
            while stack:
                c = stack.pop()
                comp.append(c)
                for nb in anchor_adj[c]:
                    if nb not in cseen:
                        cseen.add(nb)
                        stack.append(nb)
            ends = [n for n in comp if len(anchor_adj[n]) == 1]
            cur = ends[0] if ends else start
            order = [cur]
            visited_a.add(cur)
            prev = None
            while True:
                nxt = None
                for nb in anchor_adj[cur]:
                    if nb != prev and nb not in visited_a:
                        nxt = nb
                        break
                if nxt is None:
                    break
                order.append(nxt)
                visited_a.add(nxt)
                prev, cur = cur, nxt
            if len(order) >= 2:
                chains.append((hw, order))
    return chains, span_meta


def slice_polyline_by_distance(coords, target_seg_mi=TARGET_SEG_MI):
    """Split a curved [lat, lng] polyline into ~target_seg_mi equal-length sub-polylines."""
    if len(coords) < 2:
        return [coords]
    cum = [0.0]
    for i in range(len(coords) - 1):
        cum.append(cum[-1] + haversine_mi(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]))
    total = cum[-1]
    if total <= target_seg_mi * 1.15:
        return [coords]
    n_segs = max(2, math.ceil(total / target_seg_mi))
    seg_len = total / n_segs

    def interp_point(target_d):
        for i in range(len(cum) - 1):
            if cum[i] <= target_d <= cum[i + 1]:
                span = cum[i + 1] - cum[i]
                t = 0.0 if span == 0 else (target_d - cum[i]) / span
                return [
                    round(coords[i][0] + t * (coords[i + 1][0] - coords[i][0]), 5),
                    round(coords[i][1] + t * (coords[i + 1][1] - coords[i][1]), 5),
                ]
        return coords[-1]

    cuts = [seg_len * k for k in range(1, n_segs)]
    result = []
    cur_pts = [coords[0]]
    ci = 0
    for i in range(len(coords) - 1):
        while ci < len(cuts) and cum[i] <= cuts[ci] <= cum[i + 1]:
            split_pt = interp_point(cuts[ci])
            if cur_pts[-1] != split_pt:
                cur_pts.append(split_pt)
            result.append(cur_pts)
            cur_pts = [split_pt]
            ci += 1
        if cur_pts[-1] != coords[i + 1]:
            cur_pts.append(coords[i + 1])
    if len(cur_pts) >= 2:
        result.append(cur_pts)
    return result


def fetch_osrm_chunk(coords_latlng, timeout_sec):
    coord_str = ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in coords_latlng)
    last_err = None
    for base in OSRM_BASE_URLS:
        url = f"{base}/route/v1/driving/{coord_str}?overview=false&steps=true&geometries=geojson"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TruckingSimulator/5.0.3"})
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
    ap = argparse.ArgumentParser(description="Rebuild CA highway 15 mi segments from real OSRM anchor-to-anchor curves.")
    ap.add_argument("--force", action="store_true", help="Re-fetch even if ca.json already uses osm_osrm_anchors geometry.")
    ap.add_argument("--timeout", type=int, default=20, help="Per-request HTTP timeout in seconds (default: 20).")
    ap.add_argument("--skip-snap", action="store_true", help="Skip snapping rest areas onto real highway edges.")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[roads] Missing {CA_JSON}; skipping enrichment.", flush=True)
        return 0

    with open(CA_JSON, "r", encoding="utf-8") as f:
        ca_data = json.load(f)

    if ca_data.get("geometry_source") in ENRICHED_SOURCES and not args.force:
        print("[roads] CA highway geometry already built from real OSRM anchors (use --refresh-roads or --force to re-fetch).", flush=True)
        return 0

    raw_nodes = {n["id"]: n for n in ca_data.get("nodes", [])}
    anchors_only = {nid: n for nid, n in raw_nodes.items() if not is_synthetic_node(n)}
    chains, span_meta = build_anchor_chains(ca_data)

    total_spans = sum(len(order) - 1 for _, order in chains)
    print(f"[roads] Routing {len(chains)} CA highway corridors ({total_spans} real anchor spans, no synthetic midpoints) ...", flush=True)

    span_curves = {}  # (hw, u, v) -> [lat, lng] polyline
    ok_spans = 0
    t0 = time.time()

    for idx, (hw, order) in enumerate(chains, 1):
        n_sp = len(order) - 1
        print(f"[roads] [{idx}/{len(chains)}] {hw} ({n_sp} spans) ... ", end="", flush=True)
        hw_ok = 0
        try:
            pos = 0
            while pos < len(order) - 1:
                end = min(len(order), pos + MAX_WAYPOINTS_PER_REQ)
                sub = order[pos:end]
                pts = [(anchors_only[nid]["lat"], anchors_only[nid]["lng"]) for nid in sub]
                legs = fetch_osrm_chunk(pts, args.timeout)
                if len(legs) != len(sub) - 1:
                    raise RuntimeError(f"Expected {len(sub) - 1} legs, got {len(legs)}")
                for i, leg in enumerate(legs):
                    u, v = sub[i], sub[i + 1]
                    raw_coords = extract_leg_latlng(leg)
                    if len(raw_coords) < 2:
                        continue
                    simp = dp_simplify(raw_coords, tol_deg=0.0008)
                    span_curves[(hw, u, v)] = simp
                    ok_spans += 1
                    hw_ok += 1
                pos = end - 1
                if pos < len(order) - 1:
                    time.sleep(0.15)
            print(f"OK ({hw_ok}/{n_sp})", flush=True)
        except Exception as err:
            print(f"FAILED ({err})", flush=True)
            if "CERTIFICATE_VERIFY_FAILED" in str(err):
                print("[roads] macOS Python SSL cert error detected. Run: /Applications/Python\\ 3.*/Install\\ Certificates.command", flush=True)
                break
        time.sleep(0.15)

    elapsed = round(time.time() - t0, 1)
    if ok_spans < total_spans * 0.5:
        print(f"[roads] Only {ok_spans}/{total_spans} anchor spans fetched ({elapsed}s). Keeping existing local road graph unchanged.", flush=True)
        return 0

    # Rebuild nodes & ~15 mi directed edges strictly along real curved centerlines
    new_nodes = dict(anchors_only)
    new_edges = []
    seg_counter = 0

    for hw, order in chains:
        for i in range(len(order) - 1):
            u, v = order[i], order[i + 1]
            meta = span_meta[(hw, u, v)]
            fwd_dir, rev_dir, area, speed, fallback_coords = meta
            curve = span_curves.get((hw, u, v), fallback_coords)
            pieces = slice_polyline_by_distance(curve, TARGET_SEG_MI)

            sub_ids = [u]
            cum_mi = 0.0
            for k in range(len(pieces) - 1):
                cum_mi += polyline_length_mi(pieces[k])
                split_pt = pieces[k][-1]
                nid = f"CA_{hw.replace('-', '')}_{seg_counter}_{k + 1}"
                new_nodes[nid] = {
                    "id": nid,
                    "lat": split_pt[0],
                    "lng": split_pt[1],
                    "name": f"{hw} MP+{round(cum_mi, 1)}",
                    "state": "CA",
                    "is_border": False,
                }
                sub_ids.append(nid)
            sub_ids.append(v)

            for k, piece in enumerate(pieces):
                a_id, b_id = sub_ids[k], sub_ids[k + 1]
                len_mi = round(max(0.5, polyline_length_mi(piece)), 2)
                base_id = f"CA_{hw.replace('-', '')}_{seg_counter}_{k}"
                new_edges.append({
                    "id": f"{base_id}_{fwd_dir}",
                    "highway": hw,
                    "direction": fwd_dir,
                    "from": a_id,
                    "to": b_id,
                    "length_mi": len_mi,
                    "base_speed_mph": speed,
                    "area_type": area,
                    "traffic_state": "clear",
                    "speed_multiplier": 1.0,
                    "is_closed": False,
                    "coords": piece,
                })
                new_edges.append({
                    "id": f"{base_id}_{rev_dir}",
                    "highway": hw,
                    "direction": rev_dir,
                    "from": b_id,
                    "to": a_id,
                    "length_mi": len_mi,
                    "base_speed_mph": speed,
                    "area_type": area,
                    "traffic_state": "clear",
                    "speed_multiplier": 1.0,
                    "is_closed": False,
                    "coords": list(reversed(piece)),
                })
            seg_counter += 1

    today = datetime.date.today().isoformat()
    ca_data["nodes"] = list(new_nodes.values())
    ca_data["edges"] = new_edges
    ca_data["geometry_source"] = "osm_osrm_anchors"
    ca_data["collected_at"] = today
    ca_data["anchor_spans_ok"] = ok_spans
    ca_data["anchor_spans_total"] = total_spans
    ca_data["stats"] = {
        **ca_data.get("stats", {}),
        "nodes": len(new_nodes),
        "directed_edges": len(new_edges),
    }
    atomic_write_json(CA_JSON, ca_data)
    print(f"[roads] Rebuilt {len(new_nodes)} nodes & {len(new_edges)} directed edges ({ok_spans}/{total_spans} real spans) in {elapsed}s -> {CA_JSON}", flush=True)

    if not args.skip_snap and os.path.isfile(RA_JSON):
        with open(RA_JSON, "r", encoding="utf-8") as f:
            ra_data = json.load(f)
        snapped = 0
        for ra in ra_data.get("rest_areas", []):
            hw = ra.get("highway")
            raw_lat = ra.get("raw_lat", ra["lat"])
            raw_lng = ra.get("raw_lng", ra["lng"])
            best_d, best_pt, best_edge = 1e9, None, None
            for edge in new_edges:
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
        ra_data["geometry_source"] = "osm_osrm_anchors_snapped"
        ra_data["collected_at"] = today
        atomic_write_json(RA_JSON, ra_data)
        print(f"[roads] Snapped {snapped}/{len(ra_data.get('rest_areas', []))} rest areas onto real highway edges.", flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main())
