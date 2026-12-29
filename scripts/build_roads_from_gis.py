#!/usr/bin/env python3
"""
V5.6.0 High-Precision USDOT BTS NHS Highway Graph Builder (Python 3 stdlib).

Design priorities: ACCURACY & COMPLETENESS FIRST (build once accurately, then
start.command skips in 0s forever). Zero silent ruler-straight line fallbacks.

Key algorithms:
1. TRUE PERPENDICULAR POINT-TO-SEGMENT SNAPPING:
   Single-highway MP+ / waypoint nodes project perpendicularly onto the exact
   closest NHS polyline segment (not just the nearest discrete vertex).
2. TRUE GEOMETRIC INTERSECTION SNAPPING:
   Multi-highway interchange nodes snap to the real crossing/closest approach
   between their meeting highways' NHS segments.
3. TURN-PENALIZED MAINLINE DIJKSTRA:
   Strongly penalizes sharp ramp/U-turn/median hops so paths stay locked onto
   the true freeway mainline instead of jumping onto parallel frontage roads.
4. MULTI-PASS CONTINUITY BRIDGING (NO SILENT STRAIGHT LINES):
   Pass 1: 0.25 mi real road continuity snap.
   Pass 2 (only if disconnected): 0.70 mi overpass/divided-highway bridge snap.
   Pass 3 (only if disconnected): 1.80 mi county/GIS-gap bridge snap.
   Logs every single edge that still cannot be traced in a QA report
   (`data/roads/reports/<state>_qa.json`) + terminal summary.
5. HIGH-PRECISION CURVES:
   Douglas-Peucker tol_deg = 0.00005 (~5 m) preserves coastal, mountain, and
   urban freeway curves tightly against the OSM basemap.
6. 100% BACKWARD COMPATIBLE:
   Preserves every node ID, edge ID, highway, direction, area_type, lanes,
   speed_limit_mph, border node, terminal connector, live traffic Markov chain,
   roadwork cones, one-way closures, and Dijkstra ETA.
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
QA_REPORT_PATH = os.path.join(ROOT, "data", "roads", "reports", "ca_qa.json")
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
GIS_SOURCE_TAG = "usdot_nhs_gis_v561"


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


def max_step_mi(coords):
    if len(coords) < 2:
        return 0.0
    return max(
        haversine_mi(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        for i in range(1, len(coords))
    )


def project_point_to_segment(plat, plng, alat, alng, blat, blng):
    """Return (proj_lat, proj_lng, dist_mi) of perpendicular projection onto segment a-b."""
    dx = blng - alng
    dy = blat - alat
    denom = dx * dx + dy * dy
    if denom == 0.0:
        return alat, alng, haversine_mi(plat, plng, alat, alng)
    t = max(0.0, min(1.0, ((plng - alng) * dx + (plat - alat) * dy) / denom))
    qlat = alat + t * dy
    qlng = alng + t * dx
    return qlat, qlng, haversine_mi(plat, plng, qlat, qlng)


def segment_intersection(a1, a2, b1, b2):
    """Return (lat, lng) if 2D segments a1-a2 and b1-b2 properly intersect, else None."""
    x1, y1 = a1[1], a1[0]
    x2, y2 = a2[1], a2[0]
    x3, y3 = b1[1], b1[0]
    x4, y4 = b2[1], b2[0]
    denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denom) < 1e-12:
        return None
    t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom
    u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom
    if 0.0 <= t <= 1.0 and 0.0 <= u <= 1.0:
        return (y1 + t * (y2 - y1), x1 + t * (x2 - x1))
    return None


def dp_simplify(coords, tol_deg=0.00005):
    """High-precision Douglas-Peucker (~5 m tolerance at tol_deg=0.00005)."""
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


def _vec_dot_cos(a, b, c):
    v1x, v1y = b[1] - a[1], b[0] - a[0]
    v2x, v2y = c[1] - b[1], c[0] - b[0]
    n1 = math.hypot(v1x, v1y)
    n2 = math.hypot(v2x, v2y)
    if n1 == 0 or n2 == 0:
        return 1.0
    return (v1x * v2x + v1y * v2y) / (n1 * n2)


def prune_sharp_spikes(coords, max_leg_mi=0.6, min_cos=-0.5):
    pts = list(coords)
    if len(pts) < 3:
        return pts
    out = [pts[0]]
    i = 1
    while i < len(pts) - 1:
        prev_pt, cur_pt, next_pt = out[-1], pts[i], pts[i + 1]
        d1 = haversine_mi(prev_pt[0], prev_pt[1], cur_pt[0], cur_pt[1])
        d2 = haversine_mi(cur_pt[0], cur_pt[1], next_pt[0], next_pt[1])
        if d1 <= max_leg_mi and d2 <= max_leg_mi and _vec_dot_cos(prev_pt, cur_pt, next_pt) < min_cos:
            i += 1
            continue
        out.append(cur_pt)
        i += 1
    out.append(pts[-1])
    return out


def parse_hw_key(hw_label):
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
        out.append((round(lat, 5), round(lon, 5)))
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
    keys = set()
    raw_r = props.get("Route") if "Route" in props else props.get("ROUTE")
    if raw_r is not None:
        try:
            keys.add((None, int(raw_r)))
        except (TypeError, ValueError):
            pass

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

    if lname:
        for pat, p_code in (
            (r"\bI[-\s]?(\d+)\b", "I"),
            (r"\bUS[-\s]?(\d+)\b", "U"),
            (r"\b(?:SR|CA)[-\s]?(\d+)\b", "S"),
        ):
            for m in re.finditer(pat, lname):
                keys.add((p_code, int(m.group(1))))
    return keys


def group_segments_by_highway(features, target_hw_labels):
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
    all_features = []
    offset = 0
    where_clause = f"STFIPS={stfips} AND (SIGNT1 IN ('I','U','S') OR SIGN1 IS NOT NULL OR LNAME IS NOT NULL)"
    page_num = 0
    while True:
        page_num += 1
        params = urllib.parse.urlencode({
            "where": where_clause,
            "outFields": "STFIPS,SIGN1,SIGNT1,SIGNN1,LNAME",
            "outSR": "4326",
            "returnGeometry": "true",
            "orderByFields": "OBJECTID ASC",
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

        if not feats or (not payload.get("exceededTransferLimit") and len(feats) < page_size):
            break
        offset += len(feats)
        if page_num >= 60:
            break
    return all_features


class SpatialIndex:
    def __init__(self, cell_deg=0.01):
        self.cell_deg = cell_deg
        self.cells = defaultdict(list)

    def _key(self, lat, lng):
        return (int(math.floor(lat / self.cell_deg)), int(math.floor(lng / self.cell_deg)))

    def add(self, item, lat, lng):
        self.cells[self._key(lat, lng)].append((item, lat, lng))

    def query_radius_cells(self, lat, lng, radius_deg):
        r = max(1, int(math.ceil(radius_deg / self.cell_deg)))
        cx, cy = self._key(lat, lng)
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                for entry in self.cells.get((cx + dx, cy + dy), ()):
                    yield entry


def build_seg_index(segs, cell_deg=0.02):
    """Spatial index over individual line sub-segments (a, b) for exact perpendicular projection."""
    idx = defaultdict(list)
    for si, seg in enumerate(segs):
        for i in range(len(seg) - 1):
            a, b = seg[i], seg[i + 1]
            cmin_x = int(math.floor(min(a[0], b[0]) / cell_deg))
            cmax_x = int(math.floor(max(a[0], b[0]) / cell_deg))
            cmin_y = int(math.floor(min(a[1], b[1]) / cell_deg))
            cmax_y = int(math.floor(max(a[1], b[1]) / cell_deg))
            for cx in range(cmin_x, cmax_x + 1):
                for cy in range(cmin_y, cmax_y + 1):
                    idx[(cx, cy)].append((a, b))
    return idx, cell_deg


def nearest_projection(seg_idx, cell_deg, lat, lng, max_mi=4.0):
    rad_deg = max_mi / 52.0
    r = max(1, int(math.ceil(rad_deg / cell_deg)))
    cx = int(math.floor(lat / cell_deg))
    cy = int(math.floor(lng / cell_deg))
    best = None
    best_d = max_mi + 1e-9
    for dx in range(-r, r + 1):
        for dy in range(-r, r + 1):
            for a, b in seg_idx.get((cx + dx, cy + dy), ()):
                qlat, qlng, d = project_point_to_segment(lat, lng, a[0], a[1], b[0], b[1])
                if d < best_d:
                    best_d = d
                    best = (qlat, qlng, d)
    return best


def nearest_crossing(seg_idx_a, cell_a, seg_idx_b, cell_b, lat, lng, search_mi=3.0):
    """Find true geometric line-segment intersection of two highways closest to (lat, lng)."""
    rad_deg = search_mi / 52.0
    def collect(sidx, cdeg):
        r = max(1, int(math.ceil(rad_deg / cdeg)))
        cx, cy = int(math.floor(lat / cdeg)), int(math.floor(lng / cdeg))
        seen = set()
        out = []
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                for pair in sidx.get((cx + dx, cy + dy), ()):
                    if pair not in seen:
                        seen.add(pair)
                        out.append(pair)
        return out

    segs_a = collect(seg_idx_a, cell_a)
    segs_b = collect(seg_idx_b, cell_b)
    best = None
    best_d = search_mi + 1e-9
    for a1, a2 in segs_a:
        for b1, b2 in segs_b:
            pt = segment_intersection(a1, a2, b1, b2)
            if pt:
                d = haversine_mi(lat, lng, pt[0], pt[1])
                if d < best_d:
                    best_d = d
                    best = (pt[0], pt[1], d)
    return best


def build_highway_graph(segs, snap_mi=0.25):
    coords = []
    coord_to_id = {}
    adj = defaultdict(list)

    def get_vid(lat, lng):
        key = (round(lat, 4), round(lng, 4))
        vid = coord_to_id.get(key)
        if vid is None:
            vid = len(coords)
            coord_to_id[key] = vid
            coords.append((lat, lng))
        return vid

    def add_link(u, v, is_bridge=False):
        if u == v:
            return
        d = haversine_mi(coords[u][0], coords[u][1], coords[v][0], coords[v][1])
        adj[u].append((v, d, is_bridge))
        adj[v].append((u, d, is_bridge))

    endpoints = set()
    for seg in segs:
        prev_v = None
        for i, (lat, lng) in enumerate(seg):
            v = get_vid(lat, lng)
            if i == 0 or i == len(seg) - 1:
                endpoints.add(v)
            if prev_v is not None:
                add_link(prev_v, v, is_bridge=False)
            prev_v = v

    v_grid = SpatialIndex(cell_deg=0.01)
    for vid, (lat, lng) in enumerate(coords):
        v_grid.add(vid, lat, lng)

    rad_deg = snap_mi / 52.0
    for u in endpoints:
        ulat, ulng = coords[u]
        for v, vlat, vlng in v_grid.query_radius_cells(ulat, ulng, rad_deg):
            if v == u:
                continue
            d = haversine_mi(ulat, ulng, vlat, vlng)
            if d <= snap_mi:
                add_link(u, v, is_bridge=True)

    return coords, adj, v_grid


def turn_penalized_dijkstra(coords, adj, start_vid, end_vid, max_dist_mi):
    """
    Mainline-preferring Dijkstra: adds a gentle penalty for sharp turns (> ~60°)
    and a small cost on synthetic gap bridges so paths lock onto real freeways.
    """
    if start_vid == end_vid:
        return [list(coords[start_vid])]
    # Heap items: (score, true_dist_mi, cur_vid, prev_vid_or_None)
    pq = [(0.0, 0.0, start_vid, -1)]
    best_score = {(start_vid, -1): 0.0}
    parent = {}

    while pq:
        score, true_d, u, prev_u = heapq.heappop(pq)
        if true_d > max_dist_mi:
            continue
        state = (u, prev_u)
        if score > best_score.get(state, 1e18):
            continue
        if u == end_vid:
            path = []
            cur_state = state
            while cur_state is not None:
                vid = cur_state[0]
                path.append([round(coords[vid][0], 5), round(coords[vid][1], 5)])
                cur_state = parent.get(cur_state)
            path.reverse()
            return path
        for v, w, is_bridge in adj.get(u, ()):
            if v == prev_u:
                continue
            nd = true_d + w
            if nd > max_dist_mi:
                continue
            turn_pen = 0.0
            if prev_u >= 0:
                cos_ang = _vec_dot_cos(coords[prev_u], coords[u], coords[v])
                if cos_ang < 0.0:
                    turn_pen = 0.35  # strong penalty against U-turns / ramp reversals
                elif cos_ang < 0.5:
                    turn_pen = 0.08  # mild penalty against sharp turns
            bridge_pen = 0.12 if is_bridge else 0.0
            nscore = score + w + turn_pen + bridge_pen
            nstate = (v, u)
            if nscore < best_score.get(nstate, 1e18):
                best_score[nstate] = nscore
                parent[nstate] = state
                heapq.heappush(pq, (nscore, nd, v, u))
    return None


def snap_nodes_precisely(ca, hw_seg_indices):
    """Snap single-highway nodes via perpendicular projection & interchanges via true intersection."""
    node_hws = defaultdict(set)
    for e in ca.get("edges", []):
        hw = e["highway"]
        if hw in hw_seg_indices:
            node_hws[e["from"]].add(hw)
            node_hws[e["to"]].add(hw)

    snapped_proj = 0
    snapped_cross = 0
    for n in ca.get("nodes", []):
        if n.get("is_border"):
            continue
        hws = sorted(node_hws.get(n["id"], ()))
        if not hws:
            continue
        lat, lng = float(n["lat"]), float(n["lng"])

        if len(hws) == 1:
            sidx, cdeg = hw_seg_indices[hws[0]]
            hit = nearest_projection(sidx, cdeg, lat, lng, max_mi=4.0)
            if hit:
                n["lat"], n["lng"] = round(hit[0], 5), round(hit[1], 5)
                snapped_proj += 1
        else:
            # Try true geometric line-segment crossing between first pair of meeting highways
            found_cross = None
            for i in range(len(hws)):
                for j in range(i + 1, len(hws)):
                    si_a, ca_d = hw_seg_indices[hws[i]]
                    si_b, cb_d = hw_seg_indices[hws[j]]
                    cross = nearest_crossing(si_a, ca_d, si_b, cb_d, lat, lng, search_mi=3.0)
                    if cross and (found_cross is None or cross[2] < found_cross[2]):
                        found_cross = cross
            if found_cross:
                n["lat"], n["lng"] = round(found_cross[0], 5), round(found_cross[1], 5)
                snapped_cross += 1
            else:
                projs = []
                for hw in hws:
                    sidx, cdeg = hw_seg_indices[hw]
                    hit = nearest_projection(sidx, cdeg, lat, lng, max_mi=3.0)
                    if hit:
                        projs.append(hit)
                if projs:
                    avg_lat = sum(p[0] for p in projs) / len(projs)
                    avg_lng = sum(p[1] for p in projs) / len(projs)
                    n["lat"], n["lng"] = round(avg_lat, 5), round(avg_lng, 5)
                    snapped_proj += 1
    return snapped_proj, snapped_cross


def nearest_vertices_k(v_grid, lat, lng, max_mi=4.0, k=6):
    rad_deg = max_mi / 52.0
    hits = []
    for vid, plat, plng in v_grid.query_radius_cells(lat, lng, rad_deg):
        d = haversine_mi(lat, lng, plat, plng)
        if d <= max_mi:
            hits.append((d, vid, plat, plng))
    hits.sort(key=lambda x: x[0])
    # Deduplicate very close points from same carriageway (keep diverse sides)
    chosen = []
    for d, vid, plat, plng in hits:
        if len(chosen) >= k:
            break
        chosen.append((vid, plat, plng, d))
    return chosen


def trace_edge_multipass(hw, segs, graphs_cache, start_exact, end_exact, direct_mi):
    """Try progressively wider continuity bridge passes: 0.25 -> 0.70 -> 1.80 mi."""
    max_allowed = max(5.0, direct_mi * 1.65)
    for snap_mi in (0.25, 0.70, 1.80):
        key = (hw, snap_mi)
        if key not in graphs_cache:
            graphs_cache[key] = build_highway_graph(segs, snap_mi=snap_mi)
        coords, adj, v_grid = graphs_cache[key]
        s_hits = nearest_vertices_k(v_grid, start_exact[0], start_exact[1], max_mi=4.0, k=4)
        e_hits = nearest_vertices_k(v_grid, end_exact[0], end_exact[1], max_mi=4.0, k=4)
        if not s_hits or not e_hits:
            continue
        raw_path = None
        for s_hit in s_hits:
            for e_hit in e_hits:
                cand = turn_penalized_dijkstra(coords, adj, s_hit[0], e_hit[0], max_allowed)
                if cand and len(cand) >= 2:
                    raw_path = cand
                    break
            if raw_path:
                break
        if raw_path and len(raw_path) >= 2:
            cleaned = prune_sharp_spikes(dp_simplify(raw_path, tol_deg=0.00005))
            if haversine_mi(start_exact[0], start_exact[1], cleaned[0][0], cleaned[0][1]) <= 0.7:
                cleaned[0] = start_exact
            else:
                cleaned = [start_exact] + cleaned
            if haversine_mi(end_exact[0], end_exact[1], cleaned[-1][0], cleaned[-1][1]) <= 0.7:
                cleaned[-1] = end_exact
            else:
                cleaned = cleaned + [end_exact]
            return cleaned, snap_mi
    return None, None


def atomic_write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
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
        description="V5.6.0 High-precision USDOT BTS NHS highway graph builder (accuracy first)."
    )
    ap.add_argument("--force", action="store_true", help="Rebuild even if already tagged.")
    ap.add_argument("--timeout", type=int, default=45, help="Per-page timeout in seconds.")
    ap.add_argument("--state-fips", type=int, default=6, help="State FIPS code (6 = California).")
    ap.add_argument("--input", default=None, help="Optional local GeoJSON/JSON file.")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[gis] Missing {CA_JSON}; skipping.", flush=True)
        return 0

    ca = json.load(open(CA_JSON, "r", encoding="utf-8"))
    if ca.get("geometry_source") == GIS_SOURCE_TAG and not args.force:
        print("[gis] V5.6.0 high-precision USDOT NHS highway graph already built (skipping).", flush=True)
        return 0

    target_hws = sorted({e["highway"] for e in ca.get("edges", [])})
    local_file = find_local_source(args.input)

    if local_file:
        if not os.path.isfile(local_file):
            print(f"[gis] Local source file not found: {local_file}", flush=True)
            return 1
        print(f"[gis] Loading local GIS file: {local_file} ...", flush=True)
        features = (json.load(open(local_file, "r", encoding="utf-8"))).get("features") or []
    else:
        print(f"[gis] Fetching official USDOT BTS NHS (STFIPS={args.state_fips}) ...", flush=True)
        try:
            features = fetch_nhs_state_features(args.state_fips, args.timeout)
        except Exception as err:
            print(f"[gis] FAIL ({err})", flush=True)
            print("[gis] Offline or USDOT NHS unreachable; kept existing local road graph intact.", flush=True)
            return 0

    if not features:
        print("[gis] No features returned; kept existing local road graph intact.", flush=True)
        return 0

    segs_by_hw = group_segments_by_highway(features, target_hws)
    print(f"[gis] Indexing segments for {len(segs_by_hw)}/{len(target_hws)} highways ...", flush=True)
    hw_seg_indices = {hw: build_seg_index(segs) for hw, segs in segs_by_hw.items() if segs}

    snapped_proj, snapped_cross = snap_nodes_precisely(ca, hw_seg_indices)
    print(
        f"[gis] Node snapping complete: {snapped_cross} true intersections, "
        f"{snapped_proj} perpendicular projections.",
        flush=True,
    )

    nodes = {n["id"]: n for n in ca.get("nodes", [])}
    graphs_cache = {}
    pass_counts = defaultdict(int)
    unresolved = []
    by_hw_stats = defaultdict(lambda: [0, 0])

    print(f"[gis] Tracing {len(ca.get('edges', []))} high-precision edges (tol~5m, turn-penalized Dijkstra) ...", flush=True)
    for e in ca.get("edges", []):
        hw = e["highway"]
        by_hw_stats[hw][1] += 1
        u, v = nodes.get(e["from"]), nodes.get(e["to"])
        if not u or not v:
            continue
        start_exact = [round(float(u["lat"]), 5), round(float(u["lng"]), 5)]
        end_exact = [round(float(v["lat"]), 5), round(float(v["lng"]), 5)]
        direct_mi = haversine_mi(start_exact[0], start_exact[1], end_exact[0], end_exact[1])

        segs = segs_by_hw.get(hw) or []
        if not segs:
            unresolved.append({"id": e["id"], "highway": hw, "from": e["from"], "to": e["to"], "reason": "no_nhs_segments"})
            continue

        path, used_pass = trace_edge_multipass(hw, segs, graphs_cache, start_exact, end_exact, direct_mi)
        if path:
            e["coords"] = path
            e["length_mi"] = round(max(0.5, polyline_length_mi(path)), 2)
            pass_counts[used_pass] += 1
            by_hw_stats[hw][0] += 1
        else:
            # Always keep endpoints connected to snapped nodes so roads never break in mid-air
            e["coords"] = [start_exact, end_exact]
            e["length_mi"] = round(max(0.5, direct_mi * 1.08), 2)
            unresolved.append({
                "id": e["id"],
                "highway": hw,
                "from": e["from"],
                "to": e["to"],
                "direct_mi": round(direct_mi, 2),
                "reason": "disconnected_even_at_1.8mi",
            })

    total_ok = sum(pass_counts.values())
    total_edges = len(ca.get("edges", []))
    print(f"[gis] Pass breakdown: 0.25mi={pass_counts[0.25]}, 0.70mi={pass_counts[0.7]}, 1.80mi={pass_counts[1.8]}, unresolved={len(unresolved)}", flush=True)
    for hw in sorted(by_hw_stats.keys()):
        ok, tot = by_hw_stats[hw]
        if ok < tot:
            print(f"[gis]   {hw:7s}: {ok:3d}/{tot:<3d} traced", flush=True)

    qa = {
        "generated_at": datetime.date.today().isoformat(),
        "source": GIS_SOURCE_TAG,
        "total_edges": total_edges,
        "traced_edges": total_ok,
        "pass_breakdown": {str(k): v for k, v in sorted(pass_counts.items())},
        "unresolved_edges": unresolved,
    }
    atomic_write_json(QA_REPORT_PATH, qa)

    ca["geometry_source"] = GIS_SOURCE_TAG
    ca["geometry_updated_at"] = datetime.date.today().isoformat()
    atomic_write_json(CA_JSON, ca)
    print(
        f"[gis] Done! {total_ok}/{total_edges} edges built at ~5m precision "
        f"(QA report -> data/roads/reports/ca_qa.json).",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
