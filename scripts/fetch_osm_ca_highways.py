#!/usr/bin/env python3
"""
V5.0.4 Stable & Accurate Highway Geometry Builder (OSRM Anchor-Only + Retry + Resume).

Improvements over V5.0.3:
- Retry with exponential backoff (3 attempts: 2s / 4s) across primary & backup OSRM mirrors,
  plus 0.5s polite pacing between corridors to avoid HTTP 429 rate-limiting.
- Per-span fallback: if a multi-anchor corridor request fails, retries each (u, v) span
  individually so one flaky pair never turns a whole highway into a straight line.
- Incremental cache (data/roads/states/.ca_osrm_cache.json): saves every fetched real span
  immediately. If any corridor fails, the next run only retries the missing spans.
- Strict 100% completion guard: only stamps geometry_source = "osm_osrm_anchors_v2" when
  every single anchor span (113/113) has real OSRM geometry.
- Verified BORDER_CA_AZ_I40 coordinate (34.71720, -114.48761, I-40 Colorado River Bridge).
- Snaps Rest Areas strictly onto real (geometry_ok=True) highway edges.

Safe by design:
- Atomic .tmp -> os.replace() writes.
- Exits 0 on offline/API failure so start.command never blocks offline gameplay.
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
CACHE_JSON = os.path.join(ROOT, "data", "roads", "states", ".ca_osrm_cache.json")

OSRM_BASE_URLS = [
    "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car",
]
TARGET_SEG_MI = 15.0
MAX_WAYPOINTS_PER_REQ = 25
POLITE_DELAY_SEC = 0.5
MAX_RETRIES = 3
ENRICHED_SOURCE = "osm_osrm_anchors_v3"

# Verified real-world anchor coordinate fixes (CA.gov CDFW Topock I-40 bridge)
ANCHOR_OVERRIDES = {
    "BORDER_CA_AZ_I40": (34.71720, -114.48761),
    "CA_SR99_SR46_FAM": (35.59801, -119.20816),  # Verified Famoso SR-99/SR-46 jct (was in downtown Wasco)
    "CA_US101_SR46_PR": (35.64267, -120.68753),  # Verified Paso Robles Exit 231 (was on Spring St)
}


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

    chains = []
    span_meta = {}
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
                fwd_dir = first_edge["direction"] if first_edge and first_edge["from"] == start else "SB"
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
                fwd_e = edge_meta.get((start, nxt, hw))
                rev_e = edge_meta.get((nxt, start, hw))
                f_dir = fwd_e["direction"] if fwd_e else fwd_dir
                r_dir = rev_e["direction"] if rev_e else rev_dir
                area = first_edge.get("area_type", "rural") if first_edge else "rural"
                speed = first_edge.get("base_speed_mph", 55) if first_edge else 55
                fb = [[nodes[start]["lat"], nodes[start]["lng"]], [nodes[end]["lat"], nodes[end]["lng"]]]
                span_meta[(hw, start, end)] = (f_dir, r_dir, area, speed, fb)
                span_meta[(hw, end, start)] = (r_dir, f_dir, area, speed, list(reversed(fb)))

        visited_a = set()
        for start in sorted(anchor_adj.keys(), key=lambda nid: len(anchor_adj[nid])):
            if start in visited_a:
                continue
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
    """Fetch OSRM legs with retries and exponential backoff across primary/backup mirrors."""
    coord_str = ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in coords_latlng)
    last_err = None
    for attempt in range(MAX_RETRIES):
        for base in OSRM_BASE_URLS:
            url = f"{base}/route/v1/driving/{coord_str}?overview=false&steps=true&geometries=geojson&continue_straight=true"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "TruckingSimulator/5.0.4"})
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    if data.get("code") == "Ok" and data.get("routes"):
                        return data["routes"][0].get("legs", [])
                    last_err = RuntimeError(f"OSRM code={data.get('code')}")
            except Exception as err:
                last_err = err
                if "CERTIFICATE_VERIFY_FAILED" in str(err):
                    raise
        if attempt < MAX_RETRIES - 1:
            time.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f"All OSRM endpoints failed after {MAX_RETRIES} retries: {last_err}")


def prune_uturn_spurs(coords, max_spur_mi=2.5, close_dist_mi=0.22):
    """Remove sharp out-and-back ramp loops / U-turn spurs caused by off-mainline anchors."""
    if not coords or len(coords) < 4:
        return coords
    pts = [list(c) for c in coords]
    changed = True
    passes = 0
    while changed and passes < 4:
        changed = False
        passes += 1
        out = []
        i = 0
        n = len(pts)
        while i < n:
            a = pts[i]
            jumped = False
            cum_mi = 0.0
            # Look ahead up to 24 vertices for a short out-and-back loop returning near a
            for j in range(i + 1, min(n, i + 25)):
                cum_mi += haversine_mi(pts[j - 1][0], pts[j - 1][1], pts[j][0], pts[j][1])
                if cum_mi > max_spur_mi:
                    break
                if j >= i + 2:
                    direct = haversine_mi(a[0], a[1], pts[j][0], pts[j][1])
                    if direct <= close_dist_mi and cum_mi >= max(0.30, direct * 3.0):
                        out.append(a)
                        i = j
                        changed = True
                        jumped = True
                        break
            if not jumped:
                out.append(a)
                i += 1
        pts = out
    return pts


def extract_leg_latlng(leg):
    pts = []
    for step in leg.get("steps", []):
        geom = step.get("geometry") or {}
        for lon, lat in geom.get("coordinates", []):
            pt = [round(lat, 5), round(lon, 5)]
            if not pts or pts[-1] != pt:
                pts.append(pt)
    return prune_uturn_spurs(pts)


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def span_key(hw, u, v):
    return f"{hw}|{u}|{v}"


def load_cache(force=False):
    if force or not os.path.isfile(CACHE_JSON):
        return {}
    try:
        with open(CACHE_JSON, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def main():
    ap = argparse.ArgumentParser(description="Stable OSRM anchor-to-anchor CA highway geometry builder with retry & resume.")
    ap.add_argument("--force", action="store_true", help="Clear cache and re-fetch all corridors from scratch.")
    ap.add_argument("--timeout", type=int, default=20, help="Per-request HTTP timeout in seconds (default: 20).")
    ap.add_argument("--skip-snap", action="store_true", help="Skip snapping rest areas onto real highway edges.")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[roads] Missing {CA_JSON}; skipping enrichment.", flush=True)
        return 0

    with open(CA_JSON, "r", encoding="utf-8") as f:
        ca_data = json.load(f)

    if ca_data.get("geometry_source") == ENRICHED_SOURCE and not args.force:
        print("[roads] CA highway geometry already 100% built from verified OSRM anchors (use --refresh-roads or --force to re-fetch).", flush=True)
        return 0

    raw_nodes = {n["id"]: n for n in ca_data.get("nodes", [])}
    anchors_only = {nid: dict(n) for nid, n in raw_nodes.items() if not is_synthetic_node(n)}
    for nid, (lat, lng) in ANCHOR_OVERRIDES.items():
        if nid in anchors_only:
            anchors_only[nid]["lat"] = lat
            anchors_only[nid]["lng"] = lng

    chains, span_meta = build_anchor_chains(ca_data)
    total_spans = sum(len(order) - 1 for _, order in chains)
    span_cache = load_cache(force=args.force)
    # Invalidate only cached spans touching any newly overridden anchor (keeps the rest cached!)
    if not args.force and ca_data.get("geometry_source") != ENRICHED_SOURCE and span_cache:
        evicted = [k for k in list(span_cache.keys()) if any(aid in k for aid in ("CA_SR99_SR46_FAM", "CA_US101_SR46_PR"))]
        for k in evicted:
            span_cache.pop(k, None)
        if evicted:
            print(f"[roads] Evicted {len(evicted)} stale cached span(s) for Famoso SR-99/SR-46 fix.", flush=True)

    print(f"[roads] Ensuring {total_spans} real anchor spans across {len(chains)} CA corridors (cached: {len(span_cache)}) ...", flush=True)
    failed_highways = []
    t0 = time.time()

    for idx, (hw, order) in enumerate(chains, 1):
        n_sp = len(order) - 1
        missing_pairs = [(order[i], order[i + 1]) for i in range(n_sp) if span_key(hw, order[i], order[i + 1]) not in span_cache]
        if not missing_pairs:
            print(f"[roads] [{idx}/{len(chains)}] {hw} ({n_sp}/{n_sp}) cached", flush=True)
            continue

        print(f"[roads] [{idx}/{len(chains)}] {hw} (fetching {len(missing_pairs)}/{n_sp} spans) ... ", end="", flush=True)
        hw_ok = n_sp - len(missing_pairs)
        ssl_fatal = False

        try:
            # Try full chain chunked if most spans are missing; otherwise fetch missing spans individually
            if len(missing_pairs) == n_sp and n_sp >= 2:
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
                        if len(raw_coords) >= 2:
                            span_cache[span_key(hw, u, v)] = dp_simplify(raw_coords, tol_deg=0.0008)
                            hw_ok += 1
                    pos = end - 1
                    if pos < len(order) - 1:
                        time.sleep(POLITE_DELAY_SEC)
            else:
                for u, v in missing_pairs:
                    pts = [(anchors_only[u]["lat"], anchors_only[u]["lng"]), (anchors_only[v]["lat"], anchors_only[v]["lng"])]
                    legs = fetch_osrm_chunk(pts, args.timeout)
                    if legs:
                        raw_coords = extract_leg_latlng(legs[0])
                        if len(raw_coords) >= 2:
                            span_cache[span_key(hw, u, v)] = dp_simplify(raw_coords, tol_deg=0.0008)
                            hw_ok += 1
                    time.sleep(0.3)
        except Exception as err:
            if "CERTIFICATE_VERIFY_FAILED" in str(err):
                print(f"SSL ERROR ({err})", flush=True)
                print("[roads] macOS Python SSL cert error detected. Run: /Applications/Python\\ 3.*/Install\\ Certificates.command", flush=True)
                ssl_fatal = True
            else:
                # Per-span fallback so one bad span never wipes the whole highway
                for u, v in missing_pairs:
                    if span_key(hw, u, v) in span_cache:
                        continue
                    try:
                        pts = [(anchors_only[u]["lat"], anchors_only[u]["lng"]), (anchors_only[v]["lat"], anchors_only[v]["lng"])]
                        legs = fetch_osrm_chunk(pts, args.timeout)
                        if legs:
                            raw_coords = extract_leg_latlng(legs[0])
                            if len(raw_coords) >= 2:
                                span_cache[span_key(hw, u, v)] = dp_simplify(raw_coords, tol_deg=0.0008)
                                hw_ok += 1
                    except Exception:
                        pass
                    time.sleep(0.3)

        # Save cache incrementally after each highway
        atomic_write_json(CACHE_JSON, span_cache)
        if hw_ok == n_sp:
            print(f"OK ({hw_ok}/{n_sp})", flush=True)
        else:
            print(f"PARTIAL ({hw_ok}/{n_sp})", flush=True)
            failed_highways.append(f"{hw} ({hw_ok}/{n_sp})")
        if ssl_fatal:
            break
        time.sleep(POLITE_DELAY_SEC)

    ok_spans = sum(1 for hw, order in chains for i in range(len(order) - 1) if span_key(hw, order[i], order[i + 1]) in span_cache)
    elapsed = round(time.time() - t0, 1)

    if ok_spans == 0:
        print(f"[roads] 0/{total_spans} real spans fetched ({elapsed}s). Keeping existing local road graph.", flush=True)
        return 0

    # Rebuild nodes & ~15 mi directed edges
    new_nodes = dict(anchors_only)
    new_edges = []
    seg_counter = 0

    for hw, order in chains:
        for i in range(len(order) - 1):
            u, v = order[i], order[i + 1]
            meta = span_meta[(hw, u, v)]
            fwd_dir, rev_dir, area, speed, fallback_coords = meta
            sk = span_key(hw, u, v)
            is_real = sk in span_cache
            curve = span_cache[sk] if is_real else [
                [anchors_only[u]["lat"], anchors_only[u]["lng"]],
                [anchors_only[v]["lat"], anchors_only[v]["lng"]],
            ]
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
                    "geometry_ok": is_real,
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
                    "geometry_ok": is_real,
                    "coords": list(reversed(piece)),
                })
            seg_counter += 1

    today = datetime.date.today().isoformat()
    ca_data["nodes"] = list(new_nodes.values())
    ca_data["edges"] = new_edges
    ca_data["geometry_source"] = ENRICHED_SOURCE if ok_spans == total_spans else "osm_osrm_partial"
    ca_data["collected_at"] = today
    ca_data["anchor_spans_ok"] = ok_spans
    ca_data["anchor_spans_total"] = total_spans
    ca_data["stats"] = {
        **ca_data.get("stats", {}),
        "nodes": len(new_nodes),
        "directed_edges": len(new_edges),
    }
    atomic_write_json(CA_JSON, ca_data)
    print(f"[roads] Built {len(new_nodes)} nodes & {len(new_edges)} directed edges ({ok_spans}/{total_spans} real spans) in {elapsed}s.", flush=True)
    if failed_highways:
        print(f"[roads] Incomplete corridors (will auto-resume next run): {', '.join(failed_highways)}", flush=True)

    # Snap rest areas strictly onto real (geometry_ok=True) highway edges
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
                if edge.get("highway") != hw or not edge.get("geometry_ok"):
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
        ra_data["geometry_source"] = "osm_osrm_anchors_v2_snapped" if ok_spans == total_spans else "osm_osrm_partial_snapped"
        ra_data["collected_at"] = today
        atomic_write_json(RA_JSON, ra_data)
        print(f"[roads] Snapped {snapped}/{len(ra_data.get('rest_areas', []))} rest areas onto real highway edges.", flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main())
