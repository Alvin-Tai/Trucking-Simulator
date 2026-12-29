#!/usr/bin/env python3
"""
V5.1.3 Automated Highway Interchange Anchor Verifier & Snapper (Python 3 stdlib).

Fixes the entire class of tangled interchange detours (SR-91/I-710, I-405/I-710,
I-405/I-605, I-710 LB Port, Paso Robles, Wasco, etc.) by snapping all 78 real anchor
nodes directly onto the actual OSM motorway interchange / mainline geometry using tiny
per-anchor bounding boxes (~1.7 mi radius, a few KB each).

- Multi-highway junction (>= 2 highways): finds the closest point pair between the
  two matching motorway geometries and places the anchor at their exact midpoint.
- Single-highway anchor (terminus/border/city): snaps onto the closest point of that
  matching motorway geometry.
- Saves progress incrementally into .ca_anchor_snap_cache.json (safe resume).
- Evicts ONLY affected spans from .ca_osrm_cache.json so fetch_osm_ca_highways.py
  re-routes just the updated interchanges immediately afterward.
- Stamps anchors_verified_source = "overpass_interchange_snap_v1" so start.command
  skips in 0s on every future launch unless --force is passed.
"""
import argparse
import datetime
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CA_JSON = os.path.join(ROOT, "data", "roads", "states", "ca.json")
OSRM_CACHE = os.path.join(ROOT, "data", "roads", "states", ".ca_osrm_cache.json")
SNAP_CACHE = os.path.join(ROOT, "data", "roads", "states", ".ca_anchor_snap_cache.json")
SNAP_REPORT = os.path.join(ROOT, "data", "roads", "states", ".ca_anchor_snap_report.json")

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
VERIFIED_TAG = "overpass_interchange_snap_v2_batched"
BBOX_PAD_DEG = 0.025  # ~1.7 mi half-width around each anchor
MAX_MOVE_MI = 2.5     # Safety guard against bad matches
REGION_DELAY_SEC = 2.5

# 4 regional buckets eliminate 78 rapid per-anchor HTTP 429 errors
def get_anchor_region(lat, lng):
    if lat >= 37.0:
        return "NorCal / Bay Area"
    if lat >= 35.0:
        return "Central Valley / Central Coast"
    if lng >= -117.35 or lat < 33.4:
        return "San Diego / Desert"
    return "LA / SoCal" 

# Keep already-verified border/interchange anchors pinned accurately
PINNED_ANCHORS = {
    "BORDER_CA_AZ_I40": (34.71720, -114.48761),
    "CA_SR99_SR46_FAM": (35.59801, -119.20816),
    "CA_US101_SR46_PR": (35.64267, -120.68753),
}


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
            elif t.startswith(("CA", "SR")) and t[2:].isdigit():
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


def is_synthetic_node(node):
    return " MP+" in node.get("name", "")


def query_region_motorways(anchors_batch, timeout_sec):
    """Single batched Overpass union query for all anchors in one region."""
    clauses = []
    for n in anchors_batch:
        lat, lng = n["lat"], n["lng"]
        s, w, nn, e = lat - BBOX_PAD_DEG, lng - BBOX_PAD_DEG, lat + BBOX_PAD_DEG, lng + BBOX_PAD_DEG
        clauses.append(f'way["highway"~"^(motorway|trunk)$"]["ref"]({s:.5f},{w:.5f},{nn:.5f},{e:.5f});')
    q = f'[out:json][timeout:{max(30, timeout_sec)}];({"".join(clauses)});out geom;'
    data = urllib.parse.urlencode({"data": q}).encode("utf-8")
    last_err = None
    for attempt in range(3):
        for url in OVERPASS_URLS:
            try:
                req = urllib.request.Request(url, data=data, headers={"User-Agent": "TruckingSimulator/5.2.0"})
                with urllib.request.urlopen(req, timeout=max(35, timeout_sec + 10)) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except Exception as err:
                last_err = err
                if "429" in str(err):
                    time.sleep(3.0 * (attempt + 1))
        time.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f"Overpass batch failed after retries: {last_err}")


def extract_pts_by_hw(osm_json):
    pts_by_hw = defaultdict(list)
    for el in osm_json.get("elements", []):
        if el.get("type") != "way":
            continue
        geom = el.get("geometry") or []
        if not geom:
            continue
        refs = norm_ref(el.get("tags", {}).get("ref", ""))
        pts = [(p["lat"], p["lon"]) for p in geom]
        for r in refs:
            pts_by_hw[r].extend(pts)
    return pts_by_hw


def find_best_snap(lat, lng, target_hws, pts_by_hw):
    matched = [hw for hw in target_hws if pts_by_hw.get(hw)]
    # Case 1: 2+ matching highways -> find closest pair of points between the first two matched highways
    if len(matched) >= 2:
        p1 = pts_by_hw[matched[0]][::2] or pts_by_hw[matched[0]]
        p2 = pts_by_hw[matched[1]][::2] or pts_by_hw[matched[1]]
        # Prefer points nearest the original anchor first to stay at the right interchange
        p1.sort(key=lambda p: haversine_mi(lat, lng, p[0], p[1]))
        p2.sort(key=lambda p: haversine_mi(lat, lng, p[0], p[1]))
        p1, p2 = p1[:120], p2[:120]
        best_d, best_mid = 1e9, None
        for a in p1:
            for b in p2:
                d = haversine_mi(a[0], a[1], b[0], b[1])
                if d < best_d:
                    best_d = d
                    best_mid = ((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5)
        if best_mid and best_d <= 0.6:
            return round(best_mid[0], 5), round(best_mid[1], 5), "interchange_midpoint"

    # Case 2: 1 matching highway (or closest among matched)
    if matched:
        best_d, best_pt = 1e9, None
        for hw in matched:
            for p in pts_by_hw[hw]:
                d = haversine_mi(lat, lng, p[0], p[1])
                if d < best_d:
                    best_d = d
                    best_pt = p
        if best_pt:
            return round(best_pt[0], 5), round(best_pt[1], 5), f"motorway_{matched[0]}"

    return None


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description="Verify & auto-snap all real CA highway anchor nodes onto actual OSM interchanges.")
    ap.add_argument("--force", action="store_true", help="Re-verify all anchors even if already snapped.")
    ap.add_argument("--timeout", type=int, default=15, help="Per-anchor Overpass timeout in seconds (default: 15).")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[anchors] Missing {CA_JSON}; skipping.", flush=True)
        return 0

    ca_data = json.load(open(CA_JSON, "r", encoding="utf-8"))
    if ca_data.get("anchors_verified_source") == VERIFIED_TAG and not args.force:
        print("[anchors] All 78 CA highway anchors already verified & snapped (skipping).", flush=True)
        return 0

    # Map each real anchor to the set of highways incident on it
    nodes_by_id = {n["id"]: n for n in ca_data.get("nodes", [])}
    anchors = [n for n in ca_data.get("nodes", []) if not is_synthetic_node(n)]
    anchor_hws = defaultdict(set)
    for e in ca_data.get("edges", []):
        if e["from"] in nodes_by_id and not is_synthetic_node(nodes_by_id[e["from"]]):
            anchor_hws[e["from"]].add(e["highway"])
        if e["to"] in nodes_by_id and not is_synthetic_node(nodes_by_id[e["to"]]):
            anchor_hws[e["to"]].add(e["highway"])

    cache = {}
    if not args.force and os.path.isfile(SNAP_CACHE):
        try:
            cache = json.load(open(SNAP_CACHE, "r", encoding="utf-8"))
        except Exception:
            cache = {}

    print(f"[anchors] Verifying & snapping {len(anchors)} real CA highway anchors ...", flush=True)
    moved_nodes = []
    failed = 0
    t0 = time.time()

    pending = []
    for n in anchors:
        nid = n["id"]
        if nid in PINNED_ANCHORS:
            plat, plng = PINNED_ANCHORS[nid]
            cache[nid] = {"lat": plat, "lng": plng, "method": "pinned_verified"}
            continue
        if nid in cache:
            continue
        pending.append(n)

    buckets = defaultdict(list)
    for n in pending:
        buckets[get_anchor_region(n["lat"], n["lng"])].append(n)

    region_order = ["NorCal / Bay Area", "Central Valley / Central Coast", "LA / SoCal", "San Diego / Desert"]
    active_regions = [r for r in region_order if buckets.get(r)]
    for r_idx, r_name in enumerate(active_regions, 1):
        batch = buckets[r_name]
        print(f"[anchors] Region {r_idx}/{len(active_regions)}: {r_name} ({len(batch)} anchors) ... ", end="", flush=True)
        try:
            osm = query_region_motorways(batch, args.timeout)
            pts_by_hw = extract_pts_by_hw(osm)
            snapped_cnt = 0
            for n in batch:
                nid = n["id"]
                hws = sorted(anchor_hws.get(nid, set()))
                snapped = find_best_snap(n["lat"], n["lng"], hws, pts_by_hw)
                if snapped:
                    slat, slng, method = snapped
                    dist_mi = haversine_mi(n["lat"], n["lng"], slat, slng)
                    if dist_mi <= MAX_MOVE_MI:
                        cache[nid] = {"lat": slat, "lng": slng, "method": method, "moved_mi": round(dist_mi, 3)}
                        snapped_cnt += 1
                    else:
                        cache[nid] = {"lat": n["lat"], "lng": n["lng"], "method": "kept_guard"}
                else:
                    cache[nid] = {"lat": n["lat"], "lng": n["lng"], "method": "kept_nomatch"}
            print(f"OK (snapped {snapped_cnt}/{len(batch)})", flush=True)
        except Exception as err:
            failed += len(batch)
            print(f"FAIL ({err})", flush=True)
        atomic_write_json(SNAP_CACHE, cache)
        if r_idx < len(active_regions):
            time.sleep(REGION_DELAY_SEC)

    # Apply calibrated coordinates to ca.json
    changed_ids = set()
    for n in ca_data.get("nodes", []):
        nid = n["id"]
        if nid not in cache:
            continue
        rec = cache[nid]
        d_m = haversine_mi(n["lat"], n["lng"], rec["lat"], rec["lng"]) * 1609.34
        if d_m >= 5.0:
            moved_nodes.append({
                "id": nid,
                "name": n.get("name"),
                "old": [n["lat"], n["lng"]],
                "new": [rec["lat"], rec["lng"]],
                "moved_m": round(d_m),
                "method": rec.get("method"),
            })
            n["lat"], n["lng"] = rec["lat"], rec["lng"]
            changed_ids.add(nid)

    # Evict ONLY affected spans from OSRM cache so fetch_osm_ca_highways.py re-routes just those!
    evicted = 0
    if changed_ids and os.path.isfile(OSRM_CACHE):
        try:
            oc = json.load(open(OSRM_CACHE, "r", encoding="utf-8"))
            for k in list(oc.keys()):
                parts = k.split("|")
                if len(parts) == 3 and (parts[1] in changed_ids or parts[2] in changed_ids):
                    oc.pop(k, None)
                    evicted += 1
            atomic_write_json(OSRM_CACHE, oc)
        except Exception:
            pass

    if failed == 0:
        ca_data["anchors_verified_source"] = VERIFIED_TAG
    else:
        ca_data["anchors_verified_source"] = "overpass_interchange_snap_partial"
    ca_data["anchors_verified_at"] = datetime.date.today().isoformat()
    if changed_ids:
        # Force fetch_osm_ca_highways.py to re-route the evicted spans cleanly
        ca_data["geometry_source"] = "osm_osrm_needs_resync"

    atomic_write_json(CA_JSON, ca_data)
    atomic_write_json(SNAP_REPORT, {"moved_count": len(moved_nodes), "evicted_osrm_spans": evicted, "failed": failed, "moved": moved_nodes})
    elapsed = round(time.time() - t0, 1)
    print(f"[anchors] Done in {elapsed}s: moved {len(moved_nodes)} anchors, evicted {evicted} OSRM spans, failed={failed}.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
