import { TRAFFIC_COLORS, worseTrafficState, getTrafficSummary } from '../../services/trafficService.js';
import { formatSimClock } from '../../services/clockService.js';

let leafletMap = null;
let trafficLayerGroup = null;
let trafficLegendEl = null;

const gapBridgeCache = new WeakMap();

function haversineMiFast(lat1, lng1, lat2, lng2) {
  const dy = (lat2 - lat1) * 69.0;
  const dx = (lng2 - lng1) * 69.0 * Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
  return Math.hypot(dx, dy);
}

function getBridgedRenderSegments(renderSegs) {
  if (!Array.isArray(renderSegs) || renderSegs.length === 0) return renderSegs;
  const cached = gapBridgeCache.get(renderSegs);
  if (cached) return cached;

  const CONNECTED_MI = 0.12;
  const MAX_BRIDGE_MI = 3.5;
  const byHw = new Map();
  for (const seg of renderSegs) {
    if (!seg?.hw || !Array.isArray(seg.coords) || seg.coords.length < 2) continue;
    if (!byHw.has(seg.hw)) byHw.set(seg.hw, []);
    byHw.get(seg.hw).push(seg);
  }

  const bridges = [];
  for (const [hw, segs] of byHw.entries()) {
    const ends = [];
    for (let si = 0; si < segs.length; si++) {
      const c = segs[si].coords;
      const n = c.length;
      const sLat = c[0][0], sLng = c[0][1];
      const sInLat = c[1][0], sInLng = c[1][1];
      const eLat = c[n - 1][0], eLng = c[n - 1][1];
      const eInLat = c[n - 2][0], eInLng = c[n - 2][1];
      // Outward tangent vector (pointing INTO the gap away from the segment)
      const sdLat = sLat - sInLat, sdLng = sLng - sInLng;
      const sLen = Math.hypot(sdLat, sdLng) || 1;
      const edLat = eLat - eInLat, edLng = eLng - eInLng;
      const eLen = Math.hypot(edLat, edLng) || 1;
      ends.push({ si, lat: sLat, lng: sLng, ux: sdLng / sLen, uy: sdLat / sLen, edge_id: segs[si].edge_id, isOpen: true });
      ends.push({ si, lat: eLat, lng: eLng, ux: edLng / eLen, uy: edLat / eLen, edge_id: segs[si].edge_id, isOpen: true });
    }
    // Spatial bucket (~0.004 deg ~ 0.25 mi) to identify already-connected endpoints in O(N)
    const buckets = new Map();
    const bKey = (lat, lng) => `${Math.floor(lat / 0.004)},${Math.floor(lng / 0.004)}`;
    for (let i = 0; i < ends.length; i++) {
      const k = bKey(ends[i].lat, ends[i].lng);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(i);
    }
    for (let i = 0; i < ends.length; i++) {
      const a = ends[i];
      const by = Math.floor(a.lat / 0.004), bx = Math.floor(a.lng / 0.004);
      for (let dy = -1; dy <= 1 && a.isOpen; dy++) {
        for (let dx = -1; dx <= 1 && a.isOpen; dx++) {
          const list = buckets.get(`${by + dy},${bx + dx}`);
          if (!list) continue;
          for (const j of list) {
            if (j === i || ends[j].si === a.si) continue;
            if (haversineMiFast(a.lat, a.lng, ends[j].lat, ends[j].lng) <= CONNECTED_MI) {
              a.isOpen = false;
              break;
            }
          }
        }
      }
    }
    // Collect dangling endpoints and greedily pair closest collinear facing ends
    const open = ends.filter((e) => e.isOpen);
    const used = new Set();
    const cands = [];
    for (let i = 0; i < open.length; i++) {
      const a = open[i];
      for (let j = i + 1; j < open.length; j++) {
        const b = open[j];
        if (a.si === b.si) continue;
        const d = haversineMiFast(a.lat, a.lng, b.lat, b.lng);
        if (d <= CONNECTED_MI || d > MAX_BRIDGE_MI) continue;
        const vx = b.lng - a.lng, vy = b.lat - a.lat;
        const vLen = Math.hypot(vx, vy) || 1;
        const nux = vx / vLen, nuy = vy / vLen;
        const dotA = a.ux * nux + a.uy * nuy;
        const dotB = b.ux * (-nux) + b.uy * (-nuy);
        if (dotA > 0.35 && dotB > 0.35) {
          cands.push({ i, j, d });
        }
      }
    }
    cands.sort((p, q) => p.d - q.d);
    for (const c of cands) {
      if (used.has(c.i) || used.has(c.j)) continue;
      used.add(c.i);
      used.add(c.j);
      const a = open[c.i], b = open[c.j];
      bridges.push({ hw, edge_id: a.edge_id, coords: [[a.lat, a.lng], [b.lat, b.lng]], is_bridge: true });
    }
  }

  const out = bridges.length > 0 ? [...renderSegs, ...bridges] : renderSegs;
  gapBridgeCache.set(renderSegs, out);
  return out;
}


// V5.9.0: Plan B cleanup + continuous chain merging for smooth dual-direction rendering.
// Drops stray unmodeled stubs far outside their bound logical edge, then stitches
// touching segments sharing the same (hw, edge_id) into smooth continuous polylines.
const mergedChainCache = new WeakMap();

function getMergedRenderChains(renderSegs, roadGraph) {
  if (!Array.isArray(renderSegs) || renderSegs.length === 0) return renderSegs;
  const cached = mergedChainCache.get(renderSegs);
  if (cached) return cached;

  // V5.9.2: Build per-highway index so legacy pre-V5.9 ca_render.json edge_ids
  // seamlessly remap to the nearest ~10 mi sub-edge without dropping any curved road!
  const hwEdges = new Map();
  if (roadGraph?.edges && roadGraph?.nodes) {
    for (const e of roadGraph.edges.values()) {
      const u = roadGraph.nodes.get(e.from);
      const v = roadGraph.nodes.get(e.to);
      if (!u || !v) continue;
      if (!hwEdges.has(e.highway)) hwEdges.set(e.highway, []);
      hwEdges.get(e.highway).push({ id: e.id, alat: u.lat, alng: u.lng, blat: v.lat, blng: v.lng });
    }
  }
  const distPointToEdgeMi = (lat, lng, item) => {
    const dx = item.blng - item.alng;
    const dy = item.blat - item.alat;
    const denom = dx * dx + dy * dy;
    const t = denom > 0 ? Math.max(0, Math.min(1, ((lng - item.alng) * dx + (lat - item.alat) * dy) / denom)) : 0;
    return haversineMiFast(lat, lng, item.alat + t * dy, item.alng + t * dx);
  };
  const filtered = [];
  for (const seg of renderSegs) {
    if (!seg?.coords || seg.coords.length < 2) continue;
    let eid = seg.edge_id;
    const mid = seg.coords[Math.floor(seg.coords.length / 2)];
    let needsRemap = !!(roadGraph?.edges && !roadGraph.edges.has(eid));
    // V6.2.11: Also remap when a legacy ca_render.json edge_id EXISTS in ca.json
    // but is far away (> 10 mi) from this segment (e.g. Northern US-101 pre-bound to SF edge).
    if (!needsRemap && roadGraph?.edges && roadGraph?.nodes) {
      const curEdge = roadGraph.edges.get(eid);
      const u = curEdge ? roadGraph.nodes.get(curEdge.from) : null;
      const v = curEdge ? roadGraph.nodes.get(curEdge.to) : null;
      if (u && v) {
        const curDist = distPointToEdgeMi(mid[0], mid[1], { alat: u.lat, alng: u.lng, blat: v.lat, blng: v.lng });
        if (curDist > 10) needsRemap = true;
      }
    }
    if (needsRemap) {
      const list = hwEdges.get(seg.hw);
      if (list && list.length > 0) {
        let bestId = null;
        let bestD = Infinity;
        for (const item of list) {
          const d = distPointToEdgeMi(mid[0], mid[1], item);
          if (d < bestD) { bestD = d; bestId = item.id; }
        }
        eid = bestD <= 10 ? bestId : null;
      } else {
        eid = null;
      }
    }
    filtered.push(eid === seg.edge_id ? seg : { ...seg, edge_id: eid });
  }

  // Group by (hw, edge_id) and greedily chain segments touching within 0.08 mi
  const TOUCH_MI = 0.08;
  const groups = new Map();
  for (const seg of filtered) {
    const key = `${seg.hw}|${seg.edge_id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seg);
  }

  const out = [];
  for (const segs of groups.values()) {
    const used = new Array(segs.length).fill(false);
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      let chain = segs[i].coords.slice();
      let grew = true;
      while (grew) {
        grew = false;
        const head = chain[0];
        const tail = chain[chain.length - 1];
        for (let j = 0; j < segs.length; j++) {
          if (used[j]) continue;
          const c = segs[j].coords;
          const s = c[0], e = c[c.length - 1];
          if (haversineMiFast(tail[0], tail[1], s[0], s[1]) <= TOUCH_MI) {
            chain.push(...c.slice(1)); used[j] = true; grew = true;
          } else if (haversineMiFast(tail[0], tail[1], e[0], e[1]) <= TOUCH_MI) {
            chain.push(...c.slice(0, -1).reverse()); used[j] = true; grew = true;
          } else if (haversineMiFast(head[0], head[1], e[0], e[1]) <= TOUCH_MI) {
            chain = [...c.slice(0, -1), ...chain]; used[j] = true; grew = true;
          } else if (haversineMiFast(head[0], head[1], s[0], s[1]) <= TOUCH_MI) {
            chain = [...c.slice(1).reverse(), ...chain]; used[j] = true; grew = true;
          }
        }
      }
      out.push({ hw: segs[i].hw, edge_id: segs[i].edge_id, coords: chain });
    }
  }

  mergedChainCache.set(renderSegs, out);
  return out;
}

function offsetPolyline(coords, offsetDeg) {
  if (!Array.isArray(coords) || coords.length < 2 || !offsetDeg) return coords;
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    const prev = coords[Math.max(0, i - 1)];
    const next = coords[Math.min(coords.length - 1, i + 1)];
    const dy = next[0] - prev[0];
    const dx = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    // Perpendicular unit vector rotated 90 deg right of travel direction
    const nx = dy / len;
    const ny = -dx / len;
    out.push([coords[i][0] + ny * offsetDeg, coords[i][1] + nx * offsetDeg]);
  }
  return out;
}

const CONE_ICON_SVG = (closed = false) => closed
  ? `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="#475569" stroke="#f8fafc" stroke-width="1.5"/><rect x="4.5" y="8.4" width="11" height="3.2" rx="1" fill="#f8fafc"/></svg>`
  : `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 2 L14.5 15.5 H5.5 Z" fill="#f97316" stroke="#0f172a" stroke-width="1.1" stroke-linejoin="round"/><path d="M7.6 8.8 H12.4 L13.1 11 H6.9 Z" fill="#ffffff"/><rect x="3.5" y="15" width="13" height="2.6" rx="1" fill="#f97316" stroke="#0f172a" stroke-width="1"/></svg>`;

function formatWeatherLine(e) {
  if (!e?.weather_label) return '';
  return `Weather: ${e.weather_icon || ''} ${e.weather_label}<br/>`;
}

function INCIDENT_ICON_SVG(isSevere = false) {
  const fill = isSevere ? '#b91c1c' : '#ef4444';
  return `<svg width="16" height="16" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));"><path d="M12 2L1 21h22L12 2z" fill="${fill}" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 9v5" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.5" r="1.2" fill="#ffffff"/></svg>`;
}

function formatTrafficBadge(e, showEnd = true) {
  if (e.incident_closed) {
    const endTxt = (showEnd && e.incident_end_min != null) ? ` · Clears ${formatSimClock(e.incident_end_min, false)}` : '';
    return `Closed (${e.incident_label || 'Severe Crash'}${endTxt})`;
  }
  if (e.weather_closed) return 'Closed (Weather)';
  if (e.is_closed) {
    const endTxt = (showEnd && e.roadwork_end_min != null) ? ` · Ends ${formatSimClock(e.roadwork_end_min, false)}` : '';
    return `Closed${endTxt}`;
  }
  const baseSpeed = Math.max(1, Number(e.base_speed_mph || 55));
  const base = baseSpeed * Number(e.speed_multiplier || 1);
  const workMult = Number(e.work_zone_multiplier ?? 1);
  const wxMult = Number(e.weather_speed_mult ?? 1);
  const incMult = Number(e.incident_speed_mult ?? 1);
  const effWork = workMult < 1 ? workMult : 1;
  const effWx = (wxMult > 0 && wxMult < 1) ? wxMult : 1;
  const effInc = (incMult > 0 && incMult < 1) ? incMult : 1;
  const rawMph = base * effWork * effWx * effInc;
  const mph = Math.round((effWx < 1 || effInc < 1) ? Math.max(5, rawMph) : (effWork < 1 ? Math.max(10, rawMph) : rawMph));
  const effRatio = mph / baseSpeed;
  const baseSt = e.traffic_state || 'clear';
  const label = (baseSt === 'congested' || effRatio < 0.55)
    ? 'Congested'
    : ((baseSt === 'slow' || effRatio < 0.85) ? 'Slow' : 'Free Flow');
  const incSuffix = e.incident_label
    ? ` (${e.incident_label}${(showEnd && e.incident_end_min != null) ? ` · Clears ${formatSimClock(e.incident_end_min, false)}` : ''})`
    : '';
  const rwSuffix = e.roadwork_type === 'lane_closure'
    ? ` (Construction${(showEnd && e.roadwork_end_min != null) ? ` · Ends ${formatSimClock(e.roadwork_end_min, false)}` : ''})`
    : '';
  return `${label} · ~${mph} mph${incSuffix}${rwSuffix}`;
}

function buildTrafficLegendHtml(ctx) {
  const counts = getTrafficSummary(ctx.roadGraph);
  const rwEvents = Array.isArray(ctx.repo?.state?.roadwork?.events) ? ctx.repo.state.roadwork.events : [];
  const laneCnt = rwEvents.filter((ev) => ev.type === 'lane_closure').length;
  const closedCnt = counts.closed;
  const tickMin = ctx.repo?.state?.traffic?.last_tick_min;
  const tsTxt = tickMin != null ? formatSimClock(tickMin, false) : '—';
  return `
    <div style="font-weight:700;margin-bottom:4px;font-size:11px;color:#0f172a;">Live Traffic · ${tsTxt}</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:3px;background:#22c55e;border-radius:2px;"></span>Free Flow (${counts.clear})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:3px;background:#eab308;border-radius:2px;"></span>Slow (${counts.slow})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:3px;background:#ef4444;border-radius:2px;"></span>Congested (${counts.congested})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:0;flex-shrink:0;border-top:3px dashed #475569;"></span>Closed · Work (${closedCnt})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;"><span style="display:inline-block;width:14px;height:0;flex-shrink:0;border-top:3px dashed #991b1b;"></span>Closed · Crash/Weather (${Array.from(ctx.roadGraph.edges.values()).filter((e) => e.incident_closed || e.weather_closed).length})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">${CONE_ICON_SVG(false)}<span>Road Work (${laneCnt})</span></div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">${CONE_ICON_SVG(true)}<span>Full Closure (${rwEvents.filter((ev) => ev.type === 'full_closure').length})</span></div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">${INCIDENT_ICON_SVG(false)}<span>Incidents (${(Array.isArray(ctx.repo?.state?.incidents?.events) ? ctx.repo.state.incidents.events.length : 0)})</span></div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#a855f7;"></span>Rest Area</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#f97316;border:1px solid #0f172a;"></span>Truck Stop</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#38bdf8;border:1.5px solid #0f172a;"></span>Terminal</div>
    <div style="display:flex;align-items:center;gap:6px;"><span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:#fbbf24;border:1.5px solid #0f172a;"></span>HQ Terminal</div>
  `;
}

export function refreshTrafficMapLayers(ctx) {
  if (!leafletMap || !trafficLayerGroup || !ctx?.roadGraph || typeof window.L === 'undefined') return;
  trafficLayerGroup.clearLayers();

  const zoom = leafletMap.getZoom();
  // V6.2.2: Keep zoom >= 12 dual-line split; fix corridor lookup so USDOT NHS segments
  // always split into real bidirectional parallel lines and update traffic dynamically.
  const splitDual = zoom >= 12;
  const offsetDeg = splitDual ? Math.max(0.00018, 0.00052 / Math.pow(1.45, zoom - 12)) : 0;

  // Group directed edges by physical node pair (merging concurrent highways like I-15/I-210 so max 2 lines draw)
  const corridors = new Map();
  for (const e of ctx.roadGraph.edges.values()) {
    const lo = e.from < e.to ? e.from : e.to;
    const hi = e.from < e.to ? e.to : e.from;
    const key = `${lo}|${hi}`;
    if (!corridors.has(key)) corridors.set(key, { fwd: [], rev: [] });
    if (e.from === lo) corridors.get(key).fwd.push(e);
    else corridors.get(key).rev.push(e);
  }

  const mergeDirEdges = (list) => {
    const rep = list[0];
    const anyRwClosed = list.some((x) => x.is_closed);
    const anyEmergencyClosed = list.some((x) => x.incident_closed || x.weather_closed);
    const anyClosed = anyRwClosed || anyEmergencyClosed;
    let worst = rep.traffic_state || 'clear';
    const hwSet = new Set();
    for (const x of list) {
      let xState = x.traffic_state || 'clear';
      const xSpdMult = Number(x.speed_multiplier ?? 1)
        * (Number(x.work_zone_multiplier ?? 1) < 1 ? Number(x.work_zone_multiplier) : 1)
        * ((Number(x.weather_speed_mult ?? 1) > 0 && Number(x.weather_speed_mult ?? 1) < 1) ? Number(x.weather_speed_mult) : 1)
        * ((Number(x.incident_speed_mult ?? 1) > 0 && Number(x.incident_speed_mult ?? 1) < 1) ? Number(x.incident_speed_mult) : 1);
      if (xSpdMult < 0.55) xState = worseTrafficState(xState, 'congested');
      else if (xSpdMult < 0.85) xState = worseTrafficState(xState, 'slow');
      worst = worseTrafficState(worst, xState);
      hwSet.add(x.highway);
    }
    const hws = Array.from(hwSet).join(' / ');
    return { rep, anyClosed, anyRwClosed, anyEmergencyClosed, worst, hws, list };
  };

  // Pass 1: Draw all outer dark casings first (butt lineCap eliminates 15-mi segment seams)
  const coloredItems = [];
  // V5.7.2: If pure official USDOT NHS render layer (ca_render.json) is present,
  // draw it AS-IS using the exact same dual-direction corridor logic, styling,
  // weights, offsetDeg, and popup format as the ca.json renderer below.
  const renderSegs = getMergedRenderChains(getBridgedRenderSegments(ctx?.roadRender?.segments), ctx.roadGraph);
  if (Array.isArray(renderSegs) && renderSegs.length > 0) {
    const coveredCorridors = new Set();
    const coveredHighways = new Set(renderSegs.map((s) => s.hw).filter(Boolean));
    for (const seg of renderSegs) {
      const e = ctx.roadGraph.edges.get(seg.edge_id);
      const uNode = e ? ctx.roadGraph.nodes.get(e.from) : null;
      const vNode = e ? ctx.roadGraph.nodes.get(e.to) : null;
      let withinBounds = true;
      if (e && uNode && vNode && Array.isArray(seg.coords) && seg.coords.length >= 2) {
        const mid = seg.coords[Math.floor(seg.coords.length / 2)];
        const dx = vNode.lng - uNode.lng;
        const dy = vNode.lat - uNode.lat;
        const denom = dx * dx + dy * dy;
        if (denom > 0) {
          const t = ((mid[1] - uNode.lng) * dx + (mid[0] - uNode.lat) * dy) / denom;
          if (t < -0.08 || t > 1.08) withinBounds = false;
        }
      }
      const corrKey = e ? (e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`) : null;
      const c = (e && corrKey) ? corridors.get(corrKey) : null;
      if (c && corrKey) coveredCorridors.add(corrKey);
      if (!c) {
        const wOut = e?.area_type === 'urban' ? 3.0 : 2.2;
        const clearPopup = e
          ? `${formatWeatherLine(e)}<strong>${seg.hw}</strong><br/>Traffic: ${formatTrafficBadge({ ...e, is_closed: false, traffic_state: 'clear' })}`
          : `<strong>${seg.hw}</strong>`;
        for (const sgn of [1, -1]) {
          const pairCoords = offsetPolyline(seg.coords, sgn * offsetDeg);
          window.L.polyline(pairCoords, {
            color: '#0f172a',
            weight: wOut + 1.4,
            opacity: 0.44,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(trafficLayerGroup);
          coloredItems.push({
            coords: pairCoords,
            style: { color: TRAFFIC_COLORS.clear, weight: wOut, opacity: 0.96, lineCap: 'round', lineJoin: 'round' },
            popup: clearPopup
          });
        }
        continue;
      }
      const dirs = [];
      if (c.fwd.length > 0) dirs.push(mergeDirEdges(c.fwd));
      if (c.rev.length > 0) dirs.push(mergeDirEdges(c.rev));

      if (splitDual && dirs.length >= 2) {
        for (let idx = 0; idx < dirs.length; idx++) {
          const d = dirs[idx];
          const ed = d.rep;
          const showClosed = withinBounds && d.anyClosed;
          const col = showClosed ? (d.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[d.worst] || TRAFFIC_COLORS.clear);
          const offCoords = offsetPolyline(seg.coords, idx === 0 ? offsetDeg : -offsetDeg);
          const w = ed.area_type === 'urban' ? 3.2 : 2.6;
          window.L.polyline(offCoords, {
            color: '#0f172a',
            weight: w + 1.8,
            opacity: 0.48,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(trafficLayerGroup);
          coloredItems.push({
            coords: offCoords,
            style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: showClosed ? '4, 6' : null },
            popup: `${formatWeatherLine(ed)}<strong>${d.hws} (${ed.direction})</strong><br/>Segment: ${ed.length_mi} mi · ${ed.area_type}<br/>Traffic: ${formatTrafficBadge({ ...ed, is_closed: showClosed, traffic_state: d.worst })}`
          });
        }
      } else {
        const allEdges = [...c.fwd, ...c.rev];
        const merged = mergeDirEdges(allEdges);
        const e0 = merged.rep;
        const showClosed = withinBounds && merged.anyClosed;
        const col = showClosed ? (merged.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[merged.worst] || TRAFFIC_COLORS.clear);
        const w = e0.area_type === 'urban' ? 3.2 : 2.4;
        window.L.polyline(seg.coords, {
          color: '#0f172a',
          weight: w + 1.8,
          opacity: 0.48,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(trafficLayerGroup);
        const popupLines = dirs.map((d) => `${d.rep.direction}: ${formatTrafficBadge({ ...d.rep, is_closed: d.anyClosed, traffic_state: d.worst })}`).join('<br/>');
        coloredItems.push({
          coords: seg.coords,
          style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: showClosed ? '4, 6' : null },
          popup: `${formatWeatherLine(e0)}<strong>${merged.hws}</strong> · ${e0.length_mi} mi (${e0.area_type})<br/>${popupLines}`
        });
      }
    }
    // V5.9.4: Draw any logical corridor from ca.json that has zero segments in ca_render.json
    // (e.g. non-NHS 2-lane rural highways like SR-4 Brentwood <-> Stockton I-5).
    for (const [key, c] of corridors.entries()) {
      if (coveredCorridors.has(key)) continue;
      // V6.1.1: Only draw straight ca.json fallback for genuinely unmapped highways
      // or the non-NHS SR-4 west gap (prevents floating straight sticks on I-80/SR-99).
      const sampleEdge = c.fwd[0] || c.rev[0];
      if (!sampleEdge) continue;
      const isSr4WestGap = sampleEdge.highway === 'SR-4' && String(sampleEdge.id || '').startsWith('CA_SR4_W_');
      if (coveredHighways.has(sampleEdge.highway) && !isSr4WestGap) continue;
      const dirs = [];
      if (c.fwd.length > 0) dirs.push(mergeDirEdges(c.fwd));
      if (c.rev.length > 0) dirs.push(mergeDirEdges(c.rev));
      if (dirs.length === 0) continue;

      if (splitDual && dirs.length >= 2) {
        for (let idx = 0; idx < dirs.length; idx++) {
          const d = dirs[idx];
          const ed = d.rep;
          if (!Array.isArray(ed.coords) || ed.coords.length < 2) continue;
          const col = d.anyClosed ? (d.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[d.worst] || TRAFFIC_COLORS.clear);
          const offCoords = offsetPolyline(ed.coords, idx === 0 ? offsetDeg : -offsetDeg);
          const w = ed.area_type === 'urban' ? 3.2 : 2.6;
          window.L.polyline(offCoords, {
            color: '#0f172a',
            weight: w + 1.8,
            opacity: 0.48,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(trafficLayerGroup);
          coloredItems.push({
            coords: offCoords,
            style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: d.anyClosed ? '4, 6' : null },
            popup: `${formatWeatherLine(ed)}<strong>${d.hws} (${ed.direction})</strong><br/>Segment: ${ed.length_mi} mi · ${ed.area_type}<br/>Traffic: ${formatTrafficBadge({ ...ed, is_closed: d.anyClosed, traffic_state: d.worst })}`
          });
        }
      } else {
        const allEdges = [...c.fwd, ...c.rev];
        const merged = mergeDirEdges(allEdges);
        const e0 = merged.rep;
        if (!Array.isArray(e0.coords) || e0.coords.length < 2) continue;
        const col = merged.anyClosed ? (merged.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[merged.worst] || TRAFFIC_COLORS.clear);
        const w = e0.area_type === 'urban' ? 3.2 : 2.4;
        window.L.polyline(e0.coords, {
          color: '#0f172a',
          weight: w + 1.8,
          opacity: 0.48,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(trafficLayerGroup);
        const popupLines = dirs.map((d) => `${d.rep.direction}: ${formatTrafficBadge({ ...d.rep, is_closed: d.anyClosed, traffic_state: d.worst })}`).join('<br/>');
        coloredItems.push({
          coords: e0.coords,
          style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: merged.anyClosed ? '4, 6' : null },
          popup: `${formatWeatherLine(e0)}<strong>${merged.hws}</strong> · ${e0.length_mi} mi (${e0.area_type})<br/>${popupLines}`
        });
      }
    }
    for (const item of coloredItems) {
      window.L.polyline(item.coords, item.style)
        .addTo(trafficLayerGroup)
        .bindPopup(item.popup);
    }
  } else {
  for (const c of corridors.values()) {
    const dirs = [];
    if (c.fwd.length > 0) dirs.push(mergeDirEdges(c.fwd));
    if (c.rev.length > 0) dirs.push(mergeDirEdges(c.rev));

    if (splitDual && dirs.length >= 2) {
      for (const d of dirs) {
        const e = d.rep;
        const col = d.anyClosed ? (d.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[d.worst] || TRAFFIC_COLORS.clear);
        const offCoords = offsetPolyline(e.coords, offsetDeg);
        const w = e.area_type === 'urban' ? 3.2 : 2.6;
        window.L.polyline(offCoords, {
          color: '#0f172a',
          weight: w + 1.8,
          opacity: 0.48,
          lineCap: 'butt',
          lineJoin: 'round',
          interactive: false
        }).addTo(trafficLayerGroup);
        coloredItems.push({
          coords: offCoords,
          style: { color: col, weight: w, opacity: 0.96, lineCap: 'butt', lineJoin: 'round', dashArray: d.anyClosed ? '4, 6' : null },
          popup: `<strong>${d.hws} (${e.direction})</strong><br/>Segment: ${e.length_mi} mi · ${e.area_type}<br/>Traffic: ${formatTrafficBadge({ ...e, is_closed: d.anyClosed, traffic_state: d.worst })}`
        });
      }
    } else {
      const allEdges = [...c.fwd, ...c.rev];
      const merged = mergeDirEdges(allEdges);
      const e0 = merged.rep;
      const col = merged.anyClosed ? (merged.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[merged.worst] || TRAFFIC_COLORS.clear);
      const w = e0.area_type === 'urban' ? 3.2 : 2.4;
      window.L.polyline(e0.coords, {
        color: '#0f172a',
        weight: w + 1.8,
        opacity: 0.48,
        lineCap: 'butt',
        lineJoin: 'round',
        interactive: false
      }).addTo(trafficLayerGroup);
      const popupLines = dirs.map((d) => `${d.rep.direction}: ${formatTrafficBadge({ ...d.rep, is_closed: d.anyClosed, traffic_state: d.worst })}`).join('<br/>');
      coloredItems.push({
        coords: e0.coords,
        style: { color: col, weight: w, opacity: 0.96, lineCap: 'butt', lineJoin: 'round', dashArray: merged.anyClosed ? '4, 6' : null },
        popup: `${formatWeatherLine(e0)}<strong>${merged.hws}</strong> · ${e0.length_mi} mi (${e0.area_type})<br/>${popupLines}`
      });
    }
  }
  // Pass 2: Draw all colored traffic segments cleanly on top of the casing layer
  for (const item of coloredItems) {
    window.L.polyline(item.coords, item.style)
      .addTo(trafficLayerGroup)
      .bindPopup(item.popup);
  }
  }

  // V6.2.9: Snap markers directly onto the rendered ca_render.json polyline for each edge,
  // and if two markers are too close, slide along the road itself (35%/65%/20%/80%) — never off-road.
  const renderCoordsByEdge = new Map();
  if (Array.isArray(renderSegs)) {
    for (const seg of renderSegs) {
      if (seg?.edge_id && Array.isArray(seg.coords) && seg.coords.length >= 2 && !renderCoordsByEdge.has(seg.edge_id)) {
        renderCoordsByEdge.set(seg.edge_id, seg.coords);
      }
    }
  }
  const placedMarkers = [];
  const getEdgeMarkerPoint = (e) => {
    const line = renderCoordsByEdge.get(e.id) || e.coords;
    if (!Array.isArray(line) || line.length === 0) return null;
    const fracs = [0.50, 0.35, 0.65, 0.22, 0.78];
    let chosen = line[Math.floor((line.length - 1) * 0.50)];
    for (const f of fracs) {
      const pt = line[Math.min(line.length - 1, Math.max(0, Math.round((line.length - 1) * f)))];
      const hit = placedMarkers.some((p) => Math.abs(p[0] - pt[0]) < 0.012 && Math.abs(p[1] - pt[1]) < 0.012);
      if (!hit) { chosen = pt; break; }
    }
    placedMarkers.push(chosen);
    return chosen;
  };

  // V5.3.0: Render traffic cone markers for active lane closures and closure badges for one-way full closures
  for (const e of ctx.roadGraph.edges.values()) {
    if (!e.roadwork_type || !Array.isArray(e.coords) || e.coords.length === 0) continue;
    const mid = getEdgeMarkerPoint(e);
    if (!mid) continue;
    const isClosed = e.roadwork_type === 'full_closure';
    const icon = window.L.divIcon({
      className: 'roadwork-cone-icon',
      html: CONE_ICON_SVG(isClosed),
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });
    const endTxt = e.roadwork_end_min != null ? `<br/>Ends: ${formatSimClock(e.roadwork_end_min, false)}` : '';
    const detailTxt = isClosed
      ? `Full Closure (${e.direction}) · Detour active`
      : formatTrafficBadge(e, false);
    window.L.marker(mid, { pane: 'markersTopPane', icon })
      .addTo(trafficLayerGroup)
      .bindPopup(`<strong>${e.highway} (${e.direction})</strong><br/>${detailTxt}${endTxt}`);
  }

  // V6.2.0: Render red alert markers for active weather-linked NPC traffic incidents
  for (const e of ctx.roadGraph.edges.values()) {
    if (!e.incident_label || !Array.isArray(e.coords) || e.coords.length === 0) continue;
    const mid = getEdgeMarkerPoint(e);
    if (!mid) continue;
    const isSevere = Boolean(e.incident_closed);
    const icon = window.L.divIcon({
      className: 'incident-alert-icon',
      html: INCIDENT_ICON_SVG(isSevere),
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });
    const endTxt = e.incident_end_min != null ? `<br/>Est. Clear: ${formatSimClock(e.incident_end_min, false)}` : '';
    window.L.marker(mid, { pane: 'markersTopPane', icon })
      .addTo(trafficLayerGroup)
      .bindPopup(`<strong>${e.highway} (${e.direction})</strong><br/>${formatWeatherLine(e)}${e.incident_label}${isSevere ? ' · Road Closed' : ''}${endTxt}`);
  }

  for (const c of ctx.roadGraph.connectors.values()) {
    window.L.polyline(c.coords, { color: '#475569', weight: 1.5, dashArray: '3, 4', opacity: 0.8 }).addTo(trafficLayerGroup);
  }

  if (trafficLegendEl) {
    trafficLegendEl.innerHTML = buildTrafficLegendHtml(ctx);
  }
}

export function initMap(mapEl, ctx) {
  if (!mapEl) return;
  if (typeof window.L !== 'undefined') {
    try {
      if (leafletMap) { leafletMap.remove(); leafletMap = null; trafficLayerGroup = null; trafficLegendEl = null; }
      leafletMap = window.L.map(mapEl, { preferCanvas: true, renderer: window.L.canvas({ tolerance: 8 }) }).setView([36.2, -119.5], 6);
      // OSM Standard with subtle desaturation CSS (keeps hwy vs local roads distinguishable)
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 15
      }).addTo(leafletMap);
      // Dedicated top pane so Rest Areas, Truck Stops, and Terminals are never covered by traffic lines
      const markerPane = leafletMap.createPane('markersTopPane');
      markerPane.style.zIndex = '650';
      // V6.2.1: Dedicated HQ pane strictly above all markers, cones, incidents, and terminals
      const hqPane = leafletMap.createPane('hqTopPane');
      hqPane.style.zIndex = '680';
      // V5.7.3: Dedicated SVG renderer for top markers so preferCanvas does NOT
      // create a full-viewport <canvas> on z-index 650 that blocks road clicks below.
      const topMarkerRenderer = window.L.svg({ pane: 'markersTopPane' });
      const hqMarkerRenderer = window.L.svg({ pane: 'hqTopPane' });
      if (ctx.geoJson) {
        window.L.geoJSON(ctx.geoJson, {
          interactive: false,
          style: (f) => (f.properties?.kind === 'active_state'
            ? { color: '#0284c7', weight: 1.6, dashArray: '5, 4', opacity: 0.75, fillOpacity: 0.04 }
            : { color: '#64748b', weight: 0.9, opacity: 0.50, fillOpacity: 0.01 })
        }).addTo(leafletMap);
      }
      // V5.1.0: Live traffic highway layer (auto-splits dual directions at zoom >= 9)
      if (ctx.roadGraph) {
        trafficLayerGroup = window.L.layerGroup().addTo(leafletMap);
        const legend = window.L.control({ position: 'bottomright' });
        legend.onAdd = () => {
          const div = window.L.DomUtil.create('div', 'traffic-legend');
          div.style.cssText = 'background:rgba(255,255,255,0.90);padding:7px 10px;border-radius:8px;font-size:11px;line-height:1.35;color:#1e293b;box-shadow:0 2px 8px rgba(15,23,42,0.18);border:1px solid rgba(15,23,42,0.12);';
          trafficLegendEl = div;
          div.innerHTML = buildTrafficLegendHtml(ctx);
          return div;
        };
        legend.addTo(leafletMap);
        refreshTrafficMapLayers(ctx);
        leafletMap.on('zoomend', () => refreshTrafficMapLayers(ctx));

        // Rest Areas layer (clickable popups, no truck icons rendered)
        for (const ra of ctx.roadGraph.restAreas || []) {
          const isTruckStop = ra.type === 'Commercial Truck Stop';
          window.L.circleMarker([ra.lat, ra.lng], {
            pane: 'markersTopPane',
            renderer: topMarkerRenderer,
            radius: isTruckStop ? 4.5 : 3.5,
            color: '#0f172a',
            fillColor: isTruckStop ? '#f97316' : '#a855f7',
            fillOpacity: 0.95,
            weight: 0.8
          })
            .addTo(leafletMap)
            .bindPopup(`<strong>${ra.name}</strong><br/>${ra.highway} (${ra.direction}) · ${ra.type}<br/>Parking: ${ra.parking_spaces} spaces<br/>Amenities: ${(ra.amenities || []).join(', ')}`);
        }
      }
      // Terminals: draw regular terminals first, then HQ strictly on top (hqTopPane)
      const sortedTerms = [...ctx.terminals].sort((a, b) => Number(Boolean(a.is_hq)) - Number(Boolean(b.is_hq)));
      for (const t of sortedTerms) {
        const count = ctx.repo.state.equipment_units.filter((u) => u.current_terminal === t.code && u.status !== 'Archived').length;
        const m = window.L.circleMarker([t.lat, t.lng], {
          pane: t.is_hq ? 'hqTopPane' : 'markersTopPane',
          renderer: t.is_hq ? hqMarkerRenderer : topMarkerRenderer,
          radius: t.is_hq ? 6.5 : 5.2,
          color: '#0f172a',
          fillColor: t.is_hq ? '#fbbf24' : '#38bdf8',
          fillOpacity: 1.0,
          weight: t.is_hq ? 2.0 : 1.5
        })
          .addTo(leafletMap)
          .bindPopup(`<strong>${t.code} — ${t.name}</strong>${t.logistics_zone ? `<br/>${t.logistics_zone}` : ''}<br/>Active Units: ${count}`);
        if (t.is_hq && typeof m.bringToFront === 'function') m.bringToFront();
      }
      return;
    } catch {
      // Fall through to offline SVG renderer
    }
  }

  // Offline SVG Lower-48 + CA Terminal Map fallback
  const proj = ([lng, lat]) => [((lng + 127) / 62) * 600, ((51 - lat) / 28) * 320];
  const paths = (ctx.geoJson?.features || [])
    .map((f) => {
      const pts = f.geometry.coordinates[0].map(proj).map((p) => p.join(',')).join(' ');
      const stroke = f.properties?.kind === 'active_state' ? '#38bdf8' : '#475569';
      const fill = f.properties?.kind === 'active_state' ? 'rgba(56,189,248,0.18)' : 'rgba(148,163,184,0.06)';
      return `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`;
    })
    .join('');

  const dots = ctx.terminals
    .map((t) => {
      const [x, y] = proj([t.lng, t.lat]);
      const col = t.is_hq ? '#fbbf24' : '#38bdf8';
      return `<circle cx="${x}" cy="${y}" r="5" fill="${col}" /><text x="${x + 7}" y="${y + 4}" fill="#e2e8f0" font-size="11">${t.code}</text>`;
    })
    .join('');

  mapEl.innerHTML = `<svg viewBox="0 0 600 320" width="100%" height="100%">${paths}${dots}<text x="12" y="305" fill="#94a3b8" font-size="11">Offline Lower 48 GeoJSON Map (Leaflet tiles load automatically when online)</text></svg>`;
}

