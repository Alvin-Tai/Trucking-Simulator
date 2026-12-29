/**
 * V5.3.0 Realistic Highway Road Work & One-Way Full Closure Engine (Caltrans-inspired).
 *
 * - lane_closure (Work Zone): 3–8 active statewide; independent 0.75x speed factor
 *   (with a 10 mph safety floor) on top of live traffic; upstream 1–2 segments receive
 *   increased congestion spillback probability in trafficService.js.
 * - full_closure (One-Way Interchange Span): 0–2 active statewide; strictly between
 *   two real highway nodes (no synthetic MP+ midpoints); prefers nighttime (22:00–05:00);
 *   NEVER closes an edge with a tractor currently on it OR within 50 miles ahead;
 *   NEVER disconnects any of the 8 logistics-hub terminals.
 */

export const WORK_ZONE_SPEED_MULT = 0.75;
export const MIN_WORK_ZONE_SPEED_MPH = 10;
export const PROTECT_AHEAD_MILES = 50;

export const LANE_CLOSURE_MIN = 3;
export const LANE_CLOSURE_MAX = 8;
export const FULL_CLOSURE_MIN = 0;
export const FULL_CLOSURE_MAX = 2;

const ROADWORK_TICK_MIN = 15;

function isSyntheticNode(node) {
  return String(node?.name || '').includes(' MP+');
}

function isNighttime(simTimeMin) {
  const minOfDay = ((Math.floor(Number(simTimeMin) || 0) % 1440) + 1440) % 1440;
  const hour = minOfDay / 60;
  return hour >= 22 || hour < 5;
}

function randInt(min, max, rng) {
  return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Collect edge IDs that currently have a driving tractor on them OR within
 * `aheadMiles` (default 50 mi) ahead along that tractor's current route.
 */
export function collectProtectedEdgeIds(roadGraph, activeDispatches = [], simTimeMin = 0, aheadMiles = PROTECT_AHEAD_MILES) {
  const protectedIds = new Set();
  if (!roadGraph?.edges || !Array.isArray(activeDispatches)) return protectedIds;

  const pathCache = new Map();
  const getPath = (orig, dest) => {
    const key = `${orig}->${dest}`;
    if (!pathCache.has(key)) {
      try { pathCache.set(key, roadGraph.findShortestPath(orig, dest, { mode: 'time' })); }
      catch { pathCache.set(key, null); }
    }
    return pathCache.get(key);
  };

  for (const plan of activeDispatches) {
    for (const leg of plan.trips || []) {
      const dep = leg.start_min != null ? Number(leg.start_min) : null;
      const arr = leg.arrive_min != null ? Number(leg.arrive_min) : null;
      if (dep == null || arr == null || arr <= dep) continue;
      if (simTimeMin < dep || simTimeMin >= arr) continue;

      const p = getPath(leg.origin_terminal, leg.destination_terminal);
      if (!p || !Array.isArray(p.edges)) continue;
      const frac = Math.min(1, Math.max(0, (simTimeMin - dep) / (arr - dep)));
      const traveledMi = p.distance_miles * frac;
      const endProtectMi = traveledMi + Math.max(0, Number(aheadMiles) || 0);

      let cursor = Number(p.start_connector?.distance_mi || 0);
      for (const e of p.edges) {
        const len = Math.max(0, Number(e.length_mi || 0));
        const eStart = cursor;
        const eEnd = cursor + len;
        if (eEnd >= traveledMi && eStart <= endProtectMi) {
          protectedIds.add(e.id);
        }
        cursor = eEnd;
      }
    }
  }
  return protectedIds;
}

/**
 * Verify all terminals remain pairwise reachable if `candidateEdgeId` were closed.
 */
function canCloseWithoutDisconnecting(roadGraph, candidateEdgeId) {
  const edge = roadGraph.edges.get(candidateEdgeId);
  if (!edge || edge.is_closed) return false;
  const codes = Array.from(roadGraph.connectors.keys());
  if (codes.length < 2) return true;

  const prevClosed = Boolean(edge.is_closed);
  edge.is_closed = true;
  try {
    // Quick BFS from each terminal entry node guarantees full reachability in < 1 ms
    for (const code of codes) {
      const startNode = roadGraph.connectors.get(code)?.entry_node;
      if (!startNode) continue;
      const visited = new Set([startNode]);
      const queue = [startNode];
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const out of roadGraph.adj.get(cur) || []) {
          if (out.is_closed) continue;
          if (!visited.has(out.to)) {
            visited.add(out.to);
            queue.push(out.to);
          }
        }
      }
      for (const other of codes) {
        const target = roadGraph.connectors.get(other)?.entry_node;
        if (target && !visited.has(target)) return false;
      }
    }
    return true;
  } finally {
    edge.is_closed = prevClosed;
  }
}

/**
 * Clear previous roadwork state from all edges and apply active events.
 */
export function applyRoadworkToGraph(roadGraph, events = []) {
  if (!roadGraph?.edges) return;
  for (const e of roadGraph.edges.values()) {
    e.is_closed = false;
    e.work_zone_multiplier = 1.0;
    e.roadwork_type = null;
    e.roadwork_end_min = null;
  }
  for (const ev of events || []) {
    const e = roadGraph.edges.get(ev.edge_id);
    if (!e) continue;
    if (ev.type === 'full_closure') {
      e.is_closed = true;
      e.work_zone_multiplier = 1.0;
    } else {
      e.is_closed = false;
      e.work_zone_multiplier = WORK_ZONE_SPEED_MULT;
    }
    e.roadwork_type = ev.type;
    e.roadwork_end_min = ev.end_min;
  }
}

/**
 * Find 1–2 upstream same-highway, same-direction edges feeding each active lane_closure.
 * Used by trafficService.js to boost congestion spillback probability.
 */
export function getUpstreamSpillbackSet(roadGraph, events = [], hops = 2) {
  const out = new Set();
  if (!roadGraph?.edges) return out;
  const incomingByNode = new Map();
  for (const e of roadGraph.edges.values()) {
    const key = `${e.highway}|${e.direction}|${e.to}`;
    if (!incomingByNode.has(key)) incomingByNode.set(key, []);
    incomingByNode.get(key).push(e);
  }

  for (const ev of events || []) {
    if (ev.type !== 'lane_closure') continue;
    const startEdge = roadGraph.edges.get(ev.edge_id);
    if (!startEdge) continue;
    let frontier = [startEdge];
    for (let h = 0; h < hops; h++) {
      const next = [];
      for (const cur of frontier) {
        const key = `${cur.highway}|${cur.direction}|${cur.from}`;
        for (const prev of incomingByNode.get(key) || []) {
          if (prev.id === startEdge.id || out.has(prev.id)) continue;
          out.add(prev.id);
          next.push(prev);
        }
      }
      frontier = next;
    }
  }
  return out;
}

/**
 * Advance roadwork events to `simTimeMin`: expire finished events, top up
 * lane_closures (3–8) and rare one-way full_closures (0–2) with safety guards.
 */
export function advanceRoadworkTo(roadGraph, savedRoadwork, simTimeMin, activeDispatches = [], rng = Math.random) {
  if (!roadGraph?.edges) return { changed: false, tickMin: 0, events: [] };
  const targetTick = Math.floor(Math.max(0, Number(simTimeMin) || 0) / ROADWORK_TICK_MIN) * ROADWORK_TICK_MIN;
  const prevTick = savedRoadwork?.last_tick_min != null ? Number(savedRoadwork.last_tick_min) : null;
  const prevEvents = Array.isArray(savedRoadwork?.events) ? savedRoadwork.events : [];

  // Filter out expired or orphaned events
  let events = prevEvents.filter((ev) => ev && roadGraph.edges.has(ev.edge_id) && Number(ev.end_min) > targetTick);
  let changed = events.length !== prevEvents.length;

  const isInit = prevTick == null;
  const ticksElapsed = isInit ? 1 : Math.floor((targetTick - prevTick) / ROADWORK_TICK_MIN);
  if (!isInit && ticksElapsed <= 0) {
    applyRoadworkToGraph(roadGraph, events);
    return { changed, tickMin: prevTick, events };
  }

  const protectedIds = collectProtectedEdgeIds(roadGraph, activeDispatches, targetTick, PROTECT_AHEAD_MILES);
  const usedEdgeIds = new Set(events.map((ev) => ev.edge_id));
  const allEdges = Array.from(roadGraph.edges.values());

  // 1. Top up lane_closure (Work Zone): 3–8 active statewide
  const laneCount = events.filter((ev) => ev.type === 'lane_closure').length;
  const targetLane = isInit ? randInt(LANE_CLOSURE_MIN, Math.min(6, LANE_CLOSURE_MAX), rng) : LANE_CLOSURE_MIN;
  const laneCandidates = allEdges.filter((e) => !usedEdgeIds.has(e.id));
  let curLane = laneCount;
  let attempts = 0;
  while ((curLane < targetLane || (curLane < LANE_CLOSURE_MAX && rng() < 0.08 * Math.min(4, ticksElapsed))) && attempts < 40 && laneCandidates.length > 0) {
    attempts++;
    const idx = Math.floor(rng() * laneCandidates.length);
    const e = laneCandidates[idx];
    if (usedEdgeIds.has(e.id)) continue;
    // Daytime maintenance (4–12h, 65%) or multi-day project (2–7d, 35%)
    const durMin = rng() < 0.65
      ? randInt(4, 12, rng) * 60
      : randInt(2, 7, rng) * 1440;
    events.push({
      id: `WZ-${e.id}-${targetTick}`,
      edge_id: e.id,
      type: 'lane_closure',
      highway: e.highway,
      direction: e.direction,
      start_min: targetTick,
      end_min: targetTick + durMin
    });
    usedEdgeIds.add(e.id);
    curLane++;
    changed = true;
  }

  // 2. Top up rare single-direction full_closure (0–2 active, prefers nighttime, real junctions, 50 mi guard, connectivity guard)
  const fullCount = events.filter((ev) => ev.type === 'full_closure').length;
  const allowNewFull = fullCount < FULL_CLOSURE_MAX && (isInit
    ? rng() < (isNighttime(targetTick) ? 0.55 : 0.25)
    : rng() < (isNighttime(targetTick) ? 0.14 : 0.03) * Math.min(4, ticksElapsed));

  if (allowNewFull) {
    // Prefer spans where both ends are real highway nodes (non-MP+)
    const realJunctionEdges = allEdges.filter((e) => {
      if (usedEdgeIds.has(e.id) || protectedIds.has(e.id)) return false;
      const nf = roadGraph.nodes.get(e.from);
      const nt = roadGraph.nodes.get(e.to);
      return nf && nt && !isSyntheticNode(nf) && !isSyntheticNode(nt);
    });
    const pool = realJunctionEdges.length > 0
      ? realJunctionEdges
      : allEdges.filter((e) => !usedEdgeIds.has(e.id) && !protectedIds.has(e.id));

    for (let k = 0; k < Math.min(12, pool.length); k++) {
      const e = pool[Math.floor(rng() * pool.length)];
      if (usedEdgeIds.has(e.id) || protectedIds.has(e.id)) continue;
      if (!canCloseWithoutDisconnecting(roadGraph, e.id)) continue;
      const durMin = isNighttime(targetTick)
        ? randInt(4, 7, rng) * 60
        : randInt(6, 18, rng) * 60;
      events.push({
        id: `CL-${e.id}-${targetTick}`,
        edge_id: e.id,
        type: 'full_closure',
        highway: e.highway,
        direction: e.direction,
        start_min: targetTick,
        end_min: targetTick + durMin
      });
      usedEdgeIds.add(e.id);
      changed = true;
      break;
    }
  }

  applyRoadworkToGraph(roadGraph, events);
  return { changed: true, tickMin: targetTick, events };
}

export function exportRoadworkSnapshot(events, lastTickMin) {
  return {
    last_tick_min: Number.isFinite(Number(lastTickMin)) ? Math.floor(Number(lastTickMin)) : 0,
    events: Array.isArray(events) ? events.map((ev) => ({ ...ev })) : []
  };
}

export function getRoadworkSummary(events = []) {
  let laneClosures = 0;
  let fullClosures = 0;
  for (const ev of events || []) {
    if (ev.type === 'full_closure') fullClosures++;
    else if (ev.type === 'lane_closure') laneClosures++;
  }
  return { laneClosures, fullClosures, total: laneClosures + fullClosures };
}
