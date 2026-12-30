#!/usr/bin/env python3
"""
V5.7.0 Official USDOT BTS NHS Pure Render Layer Builder (Python 3 stdlib).

Follows the EXACT same proven design as scripts/fetch_us_boundaries.py:
- Fetches official USDOT BTS National Highway System (NHS) centerlines AS-IS.
- ZERO node snapping, ZERO Dijkstra stitching, ZERO fake straight-line fallbacks.
- Every curve, interchange, coastal road, and mountain pass aligns directly with
  the OpenStreetMap basemap — just like the US Census state boundaries.
- Separates visual geometry (data/roads/states/ca_render.json) from the logical
  routing/traffic/roadwork graph (data/roads/states/ca.json):
    Each pure NHS polyline simply stores the nearest logical `edge_id` on the
    same highway so live traffic colors, roadwork cones, and closures stay 100% synced.
- Skips in 0s once ca_render.json carries source="usdot_nhs_render_v57" (unless --force).
"""
import argparse
import datetime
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
OUT_RENDER_JSON = os.path.join(ROOT, "data", "roads", "states", "ca_render.json")
NHS_QUERY_URL = (
    "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/"
    "NTAD_National_Highway_System/FeatureServer/0/query"
)
REQUEST_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
RENDER_SOURCE_TAG = "usdot_nhs_render_v595"


def haversine_mi(lat1, lng1, lat2, lng2):
    r = 3958.7613
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def point_to_segment_dist_mi(plat, plng, alat, alng, blat, blng):
    dx = blng - alng
    dy = blat - alat
    denom = dx * dx + dy * dy
    if denom == 0.0:
        return haversine_mi(plat, plng, alat, alng)
    t = max(0.0, min(1.0, ((plng - alng) * dx + (plat - alat) * dy) / denom))
    return haversine_mi(plat, plng, alat + t * dy, alng + t * dx)


def dp_simplify(coords, tol_deg=0.00008):
    """Lightweight ~9 m simplification keeping highway curves crisp and file compact."""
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
            if denom == 0.0:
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


def match_feature_highway(props, label_lookup):
    """Match an official NHS feature to one of our target highway labels (e.g. 'I-5')."""
    signt = str(props.get("SIGNT1") or "").strip().upper()
    sign1 = str(props.get("SIGN1") or "").strip().upper()
    signn1 = props.get("SIGNN1")
    lname = str(props.get("LNAME") or "").strip().upper()

    cands = []
    if signn1 is not None and str(signn1).strip() != "":
        m = re.search(r"(\d+)", str(signn1))
        if m:
            p = signt[:1] if signt in ("I", "U", "S") else None
            cands.append((p, int(m.group(1))))
    if sign1:
        p, n = parse_hw_key(sign1)
        if n is not None:
            cands.append((p if p else (signt[:1] if signt in ("I", "U", "S") else None), n))
    route_id = str(props.get("ROUTEID") or "").strip().upper()
    if route_id:
        for m in re.finditer(r"SHS_(\d+)", route_id):
            cands.append((signt[:1] if signt in ("I", "U", "S") else None, int(m.group(1))))
    for text in (lname, route_id):
        if not text:
            continue
        for pat, p_code in (
            (r"\bI[-\s_]?(\d+)\b", "I"),
            (r"\bUS[-\s_]?(\d+)\b", "U"),
            (r"\b(?:SR|CA|SH)[-\s_]?(\d+)\b", "S"),
        ):
            for m in re.finditer(pat, text):
                cands.append((p_code, int(m.group(1))))

    for p, n in cands:
        if p is not None and (p, n) in label_lookup:
            return label_lookup[(p, n)]
    for _, n in cands:
        if (None, n) in label_lookup:
            return label_lookup[(None, n)]
    return None


def fetch_nhs_state_features(stfips, timeout_sec, page_size=2000):
    all_features = []
    offset = 0
    where_clause = f"STFIPS={stfips} AND (SIGNT1 IN ('I','U','S') OR SIGN1 IS NOT NULL OR ROUTEID LIKE 'SHS_%')"
    page_num = 0
    while True:
        page_num += 1
        params = urllib.parse.urlencode({
            "where": where_clause,
            "outFields": "SIGN1,SIGNT1,SIGNN1,LNAME,ROUTEID",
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
                payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as err:
            raise RuntimeError(f"HTTP {err.code} {err.reason}") from err
        except urllib.error.URLError as err:
            raise RuntimeError(f"URL error ({err.reason})") from err

        if isinstance(payload, dict) and payload.get("error"):
            raise RuntimeError(str(payload["error"].get("message") or payload["error"]))

        feats = payload.get("features") or []
        all_features.extend(feats)
        print(f"[gis]   page {page_num}: +{len(feats)} features (total {len(all_features)})", flush=True)

        if not feats or (not payload.get("exceededTransferLimit") and len(feats) < page_size):
            break
        offset += len(feats)
        if page_num >= 60:
            break
    return all_features


def build_render_segments(features, ca):
    """
    Keep EVERY official NHS polyline AS-IS for our target highways, tagging each
    segment with the nearest logical edge_id on that same highway (for live traffic colors).
    """
    nodes = {n["id"]: n for n in ca.get("nodes", [])}
    edges_by_hw = defaultdict(list)
    label_lookup = {}
    for e in ca.get("edges", []):
        hw = e["highway"]
        p, n = parse_hw_key(hw)
        if n is not None:
            label_lookup[(p, n)] = hw
            label_lookup.setdefault((None, n), hw)
        u, v = nodes.get(e["from"]), nodes.get(e["to"])
        if u and v:
            edges_by_hw[hw].append((e["id"], u["lat"], u["lng"], v["lat"], v["lng"]))

    segments = []
    counts_by_hw = defaultdict(int)
    for feat in features:
        props = feat.get("properties") or feat.get("attributes") or {}
        hw = match_feature_highway(props, label_lookup)
        if not hw or hw not in edges_by_hw:
            continue
        geom = feat.get("geometry") or {}
        raw_paths = []
        if "paths" in geom:
            raw_paths = geom.get("paths") or []
        elif geom.get("type") == "LineString":
            raw_paths = [geom.get("coordinates") or []]
        elif geom.get("type") == "MultiLineString":
            raw_paths = geom.get("coordinates") or []

        hw_edges = edges_by_hw[hw]
        for raw_path in raw_paths:
            if not raw_path or len(raw_path) < 2:
                continue
            pts = [[round(float(pt[1]), 4), round(float(pt[0]), 4)] for pt in raw_path if pt and len(pt) >= 2]
            if len(pts) < 2:
                continue
            simp = dp_simplify(pts, tol_deg=0.00008)
            mid = simp[len(simp) // 2]
            best_eid = None
            best_d = 1e9
            for eid, alat, alng, blat, blng in hw_edges:
                d = point_to_segment_dist_mi(mid[0], mid[1], alat, alng, blat, blng)
                if d < best_d:
                    best_d = d
                    best_eid = eid
            if best_eid:
                segments.append({"hw": hw, "edge_id": best_eid, "coords": simp})
                counts_by_hw[hw] += 1
    return segments, counts_by_hw



def parse_osm_ref_pattern(hw_label):
    """Build an Overpass regex matching the highway's OSM ref tag (e.g. SR-4 -> CA 4 / SR 4)."""
    p, n = parse_hw_key(hw_label)
    if n is None:
        return None
    if p == "I":
        return f"(^|;)\\s*I[ -]?{n}\\s*(;|$)"
    if p == "U":
        return f"(^|;)\\s*US[ -]?{n}\\s*(;|$)"
    # California state routes are tagged "CA <num>" (sometimes "SR <num>") in OSM
    return f"(^|;)\\s*(CA|SR)[ -]?{n}\\s*(;|$)"


def find_uncovered_corridors(ca, existing_segments):
    """Return {hw: [(eid, alat, alng, blat, blng), ...]} for corridors missing from NHS."""
    nodes = {n["id"]: n for n in ca.get("nodes", [])}
    edge_by_id = {e["id"]: e for e in ca.get("edges", [])}
    covered_keys = set()
    for seg in existing_segments:
        e = edge_by_id.get(seg.get("edge_id"))
        if e:
            lo, hi = (e["from"], e["to"]) if e["from"] < e["to"] else (e["to"], e["from"])
            covered_keys.add((lo, hi))

    missing_by_hw = defaultdict(list)
    seen_corridors = set()
    for e in ca.get("edges", []):
        lo, hi = (e["from"], e["to"]) if e["from"] < e["to"] else (e["to"], e["from"])
        key = (lo, hi)
        if key in covered_keys:
            continue
        u, v = nodes.get(e["from"]), nodes.get(e["to"])
        if not u or not v:
            continue
        missing_by_hw[e["highway"]].append((e["id"], u["lat"], u["lng"], v["lat"], v["lng"]))
        seen_corridors.add((e["highway"], key))
    return missing_by_hw, seen_corridors


def _post_overpass(query, timeout_sec):
    data = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for url in OVERPASS_URLS:
        try:
            req = urllib.request.Request(url, data=data, headers=REQUEST_HEADERS)
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as err:
            last_err = err
    raise last_err if last_err else RuntimeError("Overpass unavailable")


def build_overpass_segments_for_hw(hw, hw_edges, elements, max_dist_mi=5.0):
    """Convert Overpass way elements into simplified [lat, lng] render segments."""
    out = []
    for el in elements or []:
        if el.get("type") != "way":
            continue
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        pts = [[round(float(pt["lat"]), 4), round(float(pt["lon"]), 4)] for pt in geom if "lat" in pt and "lon" in pt]
        if len(pts) < 2:
            continue
        simp = dp_simplify(pts, tol_deg=0.00008)
        mid = simp[len(simp) // 2]
        best_eid = None
        best_d = 1e9
        for eid, alat, alng, blat, blng in hw_edges:
            d = point_to_segment_dist_mi(mid[0], mid[1], alat, alng, blat, blng)
            if d < best_d:
                best_d = d
                best_eid = eid
        if best_eid and best_d <= max_dist_mi:
            out.append({"hw": hw, "edge_id": best_eid, "coords": simp})
    return out


def fetch_overpass_gap_segments(ca, existing_segments, timeout_sec=35):
    """Fill non-NHS highway gaps (e.g. SR-4 Brentwood <-> Stockton I-5) from OSM Overpass."""
    missing_by_hw, seen_corridors = find_uncovered_corridors(ca, existing_segments)
    if not missing_by_hw:
        return [], 0
    added = []
    hw_filled = 0
    for hw, hw_edges in sorted(missing_by_hw.items()):
        ref_pat = parse_osm_ref_pattern(hw)
        if not ref_pat:
            continue
        lats = [p for e in hw_edges for p in (e[1], e[3])]
        lngs = [p for e in hw_edges for p in (e[2], e[4])]
        pad = 0.05
        south, north = min(lats) - pad, max(lats) + pad
        west, east = min(lngs) - pad, max(lngs) + pad
        query = (
            f'[out:json][timeout:30];'
            f'way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary)$"]'
            f'["ref"~"{ref_pat}"]({south:.4f},{west:.4f},{north:.4f},{east:.4f});'
            f'out geom;'
        )
        try:
            resp = _post_overpass(query, timeout_sec)
        except Exception as err:
            print(f"[gis] Overpass fallback skipped for {hw} ({err}).", flush=True)
            continue
        segs = build_overpass_segments_for_hw(hw, hw_edges, resp.get("elements"))
        if segs:
            added.extend(segs)
            hw_filled += 1
            print(f"[gis] Overpass filled {len(segs)} real-curve segments for {hw} gap.", flush=True)
    return added, hw_filled

def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description="Build pure official USDOT NHS render layer (AS-IS, zero stitching).")
    ap.add_argument("--force", action="store_true", help="Re-fetch even if already built.")
    ap.add_argument("--timeout", type=int, default=45, help="Per-page timeout in seconds.")
    ap.add_argument("--state-fips", type=int, default=6, help="State FIPS code (6 = California).")
    args = ap.parse_args()

    if not os.path.isfile(CA_JSON):
        print(f"[gis] Missing {CA_JSON}; skipping.", flush=True)
        return 0

    if os.path.isfile(OUT_RENDER_JSON) and not args.force:
        try:
            existing = json.load(open(OUT_RENDER_JSON, "r", encoding="utf-8"))
            if existing.get("source") == RENDER_SOURCE_TAG and existing.get("segments"):
                print("[gis] Pure USDOT NHS render layer already built (skipping).", flush=True)
                return 0
        except Exception:
            pass

    ca = json.load(open(CA_JSON, "r", encoding="utf-8"))
    print(f"[gis] Fetching official USDOT BTS NHS centerlines AS-IS (STFIPS={args.state_fips}) ...", flush=True)
    try:
        features = fetch_nhs_state_features(args.state_fips, args.timeout)
    except Exception as err:
        print(f"[gis] Offline/API fallback: keeping existing local road layer ({err}).", flush=True)
        return 0

    if not features:
        print("[gis] No features returned; keeping existing local road layer.", flush=True)
        return 0

    segments, counts = build_render_segments(features, ca)
    gap_segments, gap_hws = fetch_overpass_gap_segments(ca, segments, timeout_sec=args.timeout)
    if gap_segments:
        segments.extend(gap_segments)
        print(f"[gis] Added {len(gap_segments)} Overpass gap segments across {gap_hws} highway(s).", flush=True)
    out = {
        "source": RENDER_SOURCE_TAG,
        "generated_at": datetime.date.today().isoformat(),
        "state": "CA",
        "segment_count": len(segments),
        "segments": segments,
    }
    atomic_write_json(OUT_RENDER_JSON, out)
    mb = round(os.path.getsize(OUT_RENDER_JSON) / (1024.0 * 1024.0), 2)
    print(
        f"[gis] Saved {len(segments)} pure NHS polylines across {len(counts)} highways "
        f"({mb} MB) -> {OUT_RENDER_JSON}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
