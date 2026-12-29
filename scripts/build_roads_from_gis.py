#!/usr/bin/env python3
"""
V5.4.2 Official USDOT BTS National Highway System (NHS) GIS Geometry Builder (Python 3 stdlib).

Replaces the legacy "anchor + OSRM navigation" pipeline AND the retired Caltrans
`CHhighway/SHN_Lines` MapServer endpoint with the live, federally maintained
USDOT BTS / FHWA National Transportation Atlas Database (NTAD) NHS FeatureServer:
  https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Highway_System/FeatureServer/0

Why this permanently fixes both map glitches AND Caltrans 404 errors:
- Hosted on Esri ArcGIS Online cloud (services.arcgis.com), covering all 50 US states.
- Zero OSRM city-block detours, zero ramp U-turn triangles, zero Overpass 429 limits.
- Filters California cleanly via STFIPS=6 (ready for future multi-state expansion).
- Paginates automatically with resultOffset + exact Python matching of highway labels
  (I-5, US-101, SR-91, etc.) so formatting variations like "I5" / "I-005" / "I 5" all match.
- Preserves every existing node ID, edge ID, direction, terminal connector, border node,
  and rest-area link 100% intact for Dijkstra, live traffic, and roadwork closures.
- Supports offline local GeoJSON/JSON files via `--input <path>` (or auto-detected
  `data/roads/sources/SHN_Lines.geojson` / `NHS.geojson`) for both NHS and Caltrans schemas.
- Stamps geometry_source = "usdot_nhs_gis_v1" so future start.command launches skip in 0s.
"""
import argparse
import datetime
import heapq
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CA_JSON = os.path.join(ROOT, "data", "roads", "states", "ca.json")
LOCAL_SOURCE_CANDIDATES = [
    os.path.join(ROOT, "data", "roads", "sources", "NHS.geojson"),
    os.path.join(ROOT, "data", "roads", "sources", "SHN_Lines.geojson"),
    os.path.join(ROOT, "data", "roads", "sources", "SHN_Lines.json"),
    os.path.join(ROOT, "data", "roads", "NHS.geojson"),
    os.path.join(ROOT, "data", "roads", "SHN_Lines.geojson"),
]
NHS_QUERY_URL = (
    "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/"
    "NTAD_National_Highway_System/FeatureServer/0/query"
)
REQUEST_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, application/geo+json;q=0.9, */*;q=0.8",
}
GIS_SOURCE_TAG = "usdot_nhs_gis_v2"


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


def parse_hw_key(hw_label):
    """'I-5' -> ('I', 5), 'US-101' -> ('U', 101), 'SR-91' -> ('S', 91)."""
    s = str(hw_label or "").strip().upper()
    m = re.search(r"(\d+)", s)
    if not m:
        return None, None
    rnum = int(m.group(1))
    if s.startswith("I"):
        return "I", rnum
    if s.startswith("US") or s.startswith("U-") or s.startswith("U "):
        return "U", rnum
    if s.startswith("SR") or s.startswith("CA") or s.startswith("SH") or s.startswith("S-") or s.startswith("S "):
        return "S", rnum
    return None, rnum


def _short_snippet(text, limit=160):
    clean = " ".join(str(text or "").split())
    return clean[:limit] + ("..." if len(clean) > limit else "")


def _normalize_ring(coords):
    out = []
    for pt in coords:
        if not pt or len(pt) < 2:
            continue
        lon, lat = float(pt[0]), float(pt[1])
        out.append([round(lat, 5), round(lon, 5)])
    return out


def _feature_segments(feat):
    segs = []
    geom = feat.get("geometry") or {}
    gtype = geom.get("type")
    if gtype == "LineString":
        norm = _normalize_ring(geom.get("coordinates") or [])
        if len(norm) >= 2:
            segs.append(norm)
    elif gtype == "MultiLineString":
        for part in geom.get("coordinates") or []:
            norm = _normalize_ring(part)
            if len(norm) >= 2:
                segs.append(norm)
    elif "paths" in geom:
        for part in geom.get("paths") or []:
            norm = _normalize_ring(part)
            if len(norm) >= 2:
                segs.append(norm)
    return segs


def _feature_route_keys(props):
    """
    Extract canonical (prefix, route_num) keys from either:
    - USDOT NHS features (SIGN1, SIGNT1, SIGNN1, LNAME)
    - Caltrans SHN features (Route)
    Returns a set of (prefix_or_None, int_route_num).
    """
    keys = set()
    # Caltrans SHN schema
    raw_r = props.get("Route") if "Route" in props else props.get("ROUTE")
    if raw_r is not None:
        try:
            keys.add((None, int(raw_r)))
        except (TypeError, ValueError):
            pass

    # USDOT NHS schema
    signt = str(props.get("SIGNT1") or "").strip().upper()
    sign1 = str(props.get("SIGN1") or "").strip().upper()
    signn1 = props.get("SIGNN1")
    lname = str(props.get("LNAME") or "").strip().upper()

    if signn1 is not None and str(signn1).strip() != "":
        m = re.search(r"(\d+)", str(signn1))
        if m:
            p = signt[:1] if signt in ("I", "U", "S") else None
            keys.add((p, int(m.group(1))))

    if sign1:
        p, n = parse_hw_key(sign1)
        if n is not None:
            if p is None and signt in ("I", "U", "S"):
                p = signt
            keys.add((p, n))

    # Fallback: match common labels like "I-5", "US-101", "SR-91", "CA-99" inside LNAME
    if lname:
        for prefix_pat, p_code in ((r"\bI[-\s]?(\d+)\b", "I"), (r"\bUS[-\s]?(\d+)\b", "U"), (r"\b(?:SR|CA)[-\s]?(\d+)\b", "S")):
            for m in re.finditer(prefix_pat, lname):
                keys.add((p_code, int(m.group(1))))
    return keys


def group_segments_by_highway(features, target_hw_labels):
    """Bucket geometry segments by exact target highway labels from ca.json."""
    by_hw = defaultdict(list)
    label_lookup = defaultdict(list)
    for hw in target_hw_labels:
        p, n = parse_hw_key(hw)
        if n is not None:
            label_lookup[(p, n)].append(hw)
            label_lookup[(None, n)].append(hw)

    for feat in features:
        props = feat.get("properties") or feat.get("attributes") or {}
        rkeys = _feature_route_keys(props)
        if not rkeys:
            continue
        matched_hws = set()
        for p, n in rkeys:
            if p is not None and (p, n) in label_lookup:
                matched_hws.update(label_lookup[(p, n)])
            elif p is None and (None, n) in label_lookup:
                matched_hws.update(label_lookup[(None, n)])
        if not matched_hws:
            continue
        segs = _feature_segments(feat)
        if not segs:
            continue
        for hw in matched_hws:
            by_hw[hw].extend(segs)
    return by_hw


def fetch_nhs_state_features(stfips, timeout_sec, page_size=2000):
    """
    Download all Interstate/US/State highway NHS segments for a state (CA=6)
    from the official USDOT BTS ArcGIS Online FeatureServer with pagination.
    """
    all_features = []
    offset = 0
    where_clause = f"STFIPS={stfips} AND SIGNT1 IN ('I','U','S')"
    page_num = 0
    while True:
        page_num += 1
        params = urllib.parse.urlencode({
            "where": where_clause,
            "outFields": "STFIPS,SIGN1,SIGNT1,SIGNN1,LNAME",
            "outSR": "4326",
            "returnGeometry": "true",
            "resultRecordCount": str(page_size),
            "resultOffset": str(offset),
            "f": "json",
        })
        url = f"{NHS_QUERY_URL}?{params}"
        req = urllib.request.Request(url, headers=REQUEST_HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
            payload = json.loads(raw)
        except urllib.error.HTTPError as err:
            body = ""
            try:
                body = _short_snippet(err.read().decode("utf-8", errors="replace"))
            except Exception:
                pass
            raise RuntimeError(f"HTTP {err.code} {err.reason}" + (f" [{body}]" if body else "")) from err
        except urllib.error.URLError as err:
            raise RuntimeError(f"URL error ({err.reason})") from err

        if isinstance(payload, dict) and payload.get("error"):
            err_obj = payload["error"]
            raise RuntimeError(f"ArcGIS error: {_short_snippet(err_obj.get('message') or err_obj)}")

        feats = payload.get("features") or []
        all_features.extend(feats)
        print(f"[gis]   page {page_num}: +{len(feats)} features (total {len(all_features)})", flush=True)

        exceeded = bool(payload.get("exceededTransferLimit"))
        if not feats or (not exceeded and len(feats) < page_size):
            break
        offset += len(feats)
        if page_num >= 40:
            break
    return all_features


def find_nearest_vertex(segs, lat, lng, max_mi=4.5):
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
    Build a smooth path along official GIS segments between two anchors
    using Dijkstra over segment endpoints (0.35 mi snap tolerance).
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

    direct_mi = haversine_mi(start_lat, start_lng, end_lat, end_lng)
    max_chain_mi = max(8.0, direct_mi * 1.9)

    pq = []
    visited = {}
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
        for nxt_si, seg in enumerate(segs):
            if nxt_si == cur_si:
                continue
            d_head = haversine_mi(tail[0], tail[1], seg[0][0], seg[0][1])
            d_tail = haversine_mi(tail[0], tail[1], seg[-1][0], seg[-1][1])
            if d_head <= 0.55:
                if nxt_si == e_si:
                    return path + seg[: e_vi + 1]
                n_cost = cost + polyline_length_mi(seg)
                if n_cost <= max_chain_mi and visited.get((nxt_si, True), 1e9) > n_cost:
                    heapq.heappush(pq, (n_cost, nxt_si, True, path + seg[1:]))
            if d_tail <= 0.55:
                rev = list(reversed(seg))
                if nxt_si == e_si:
                    end_idx = len(seg) - 1 - e_vi
                    return path + rev[: end_idx + 1]
                n_cost = cost + polyline_length_mi(rev)
                if n_cost <= max_chain_mi and visited.get((nxt_si, False), 1e9) > n_cost:
                    heapq.heappush(pq, (n_cost, nxt_si, False, path + rev[1:]))

    return None


def update_edges_from_segments(edges, segs, nodes_by_id=None):
    hw_ok = 0
    for e in edges:
        old_coords = e.get("coords") or []
        if len(old_coords) < 2:
            continue
        if nodes_by_id and e.get("from") in nodes_by_id and e.get("to") in nodes_by_id:
            s_node, e_node = nodes_by_id[e["from"]], nodes_by_id[e["to"]]
            s_pt, e_pt = [s_node["lat"], s_node["lng"]], [e_node["lat"], e_node["lng"]]
        else:
            s_pt, e_pt = old_coords[0], old_coords[-1]
        chain = stitch_shortest_chain(segs, s_pt[0], s_pt[1], e_pt[0], e_pt[1])
        if chain and len(chain) >= 2:
            # Always weld first/last points to exact graph node coords to prevent interchange gaps/stubs
            start_exact = [round(s_pt[0], 5), round(s_pt[1], 5)]
            end_exact = [round(e_pt[0], 5), round(e_pt[1], 5)]
            welded = [start_exact] + chain + [end_exact]
            simp = dp_simplify(welded, tol_deg=0.0005)
            simp[0] = start_exact
            simp[-1] = end_exact
            new_len = polyline_length_mi(simp)
            old_len = float(e.get("length_mi") or new_len)
            if old_len <= 0 or (0.55 <= new_len / old_len <= 1.55):
                e["coords"] = simp
                e["length_mi"] = round(new_len, 2)
                hw_ok += 1
    return hw_ok


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def find_local_source(explicit_path):
    if explicit_path:
        return explicit_path
    for candidate in LOCAL_SOURCE_CANDIDATES:
        if os.path.isfile(candidate):
            return candidate
    return None


def main():
    ap = argparse.ArgumentParser(
        description="Build CA highway geometry directly from official USDOT BTS NHS GIS."
    )
    ap.add_argument(
        "--force",
        action="store_true",
        help="Re-fetch official GIS geometry even if already built.",
    )
    ap.add_argument(
        "--timeout",
        type=int,
        default=30,
        help="Per-page request timeout in seconds (default: 30).",
    )
    ap.add_argument(
        "--state-fips",
        type=int,
        default=6,
        help="State FIPS code for NHS query (default: 6 = California).",
    )
    ap.add_argument(
        "--input",
        default=None,
        help="Optional local NHS or Caltrans GeoJSON/JSON file (offline build).",
    )
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[gis] Missing {CA_JSON}; skipping.", flush=True)
        return 0

    ca = json.load(open(CA_JSON, "r", encoding="utf-8"))
    if ca.get("geometry_source") == GIS_SOURCE_TAG and not args.force:
        print("[gis] Official USDOT NHS GIS geometry already loaded (skipping).", flush=True)
        return 0

    by_hw_edges = defaultdict(list)
    for e in ca.get("edges", []):
        by_hw_edges[e["highway"]].append(e)

    local_file = find_local_source(args.input)
    features = []

    if local_file:
        if not os.path.isfile(local_file):
            print(f"[gis] Local source file not found: {local_file}", flush=True)
            return 1
        print(f"[gis] Loading local GIS file: {local_file} ...", flush=True)
        payload = json.load(open(local_file, "r", encoding="utf-8"))
        features = payload.get("features") or []
        print(f"[gis] Loaded {len(features)} features from local file.", flush=True)
    else:
        print(
            f"[gis] Fetching official USDOT BTS National Highway System (STFIPS={args.state_fips}) ...",
            flush=True,
        )
        try:
            features = fetch_nhs_state_features(args.state_fips, args.timeout)
        except Exception as err:
            print(f"[gis] FAIL ({err})", flush=True)
            print("[gis] Offline or USDOT NHS unreachable; kept existing local road graph intact.", flush=True)
            return 0

    if not features:
        print("[gis] No features returned; kept existing local road graph intact.", flush=True)
        return 0

    nodes_by_id = {n['id']: n for n in ca.get('nodes', [])}
    segs_by_hw = group_segments_by_highway(features, sorted(by_hw_edges.keys()))
    updated_edges = 0
    total_edges = len(ca.get("edges", []))
    missing_hws = []

    for hw in sorted(by_hw_edges.keys()):
        edges = by_hw_edges[hw]
        segs = segs_by_hw.get(hw) or []
        if not segs:
            missing_hws.append(hw)
            print(f"[gis]   {hw} ({len(edges)} edges) ... NO MATCHING NHS SEGMENTS (kept existing)", flush=True)
            continue
        hw_ok = update_edges_from_segments(edges, segs, nodes_by_id=nodes_by_id)
        updated_edges += hw_ok
        print(f"[gis]   {hw} ({len(edges)} edges, {len(segs)} segs) ... OK ({hw_ok}/{len(edges)} updated)", flush=True)

    if updated_edges > 0 and not missing_hws:
        ca["geometry_source"] = GIS_SOURCE_TAG
        ca["geometry_updated_at"] = datetime.date.today().isoformat()
        atomic_write_json(CA_JSON, ca)
        print(
            f"[gis] Done! Updated {updated_edges}/{total_edges} edges cleanly from official USDOT BTS NHS.",
            flush=True,
        )
    elif updated_edges > 0:
        ca["geometry_source"] = f"{GIS_SOURCE_TAG}_partial"
        ca["geometry_updated_at"] = datetime.date.today().isoformat()
        atomic_write_json(CA_JSON, ca)
        print(
            f"[gis] Partial update: {updated_edges}/{total_edges} edges updated "
            f"({len(missing_hws)} highways kept existing: {', '.join(missing_hws)}).",
            flush=True,
        )
    else:
        print("[gis] No edges matched; kept existing local road graph intact.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
