/**
 * V6.2.0 Realistic Weather-Linked NPC Traffic Incident Engine (FHWA / Caltrans SigAlert calibrated).
 *
 * - Player fleet trucks are 100% immune to crashes (reserved for future insurance system).
 * - Probabilities are calibrated to real-world US highway crash exposure (FHWA / NHTSA):
 *   base per-edge 15-min rate ~0.00028 on clear midday rural 10-mi segments, scaled by
 *   area_type (urban vs rural), time-of-day traffic volume, and weather crash-risk multipliers.
 * - Severity tiers match Caltrans SigAlert categories:
 *   Minor (72%): 0.78x speed, 25–55 min
 *   Major (22%): 0.45x speed + upstream spillback, 60–150 min
 *   Severe (6%, 12% in severe weather): one-way full closure + upstream spillback, 150–300 min
 * - Automatic realistic closure handling for active dispatches:
 *   - On closed edge -> 'trapped' (no U-turn past closure gate; wait for reopening)
 *   - Approaching closed edge -> compares Detour ETA vs Hold/Wait ETA and picks optimal:
 *     'detouring' (adds Detouring badge alongside Driving) or 'holding' (replaces Driving badge).
 */

export const INCIDENT_TICK_MIN = 15;
export const BASE_CRASH_PROB_PER_EDGE_15M = 0.00028;
export const MAX_ACTIVE_INCIDENTS_SAFETY_CAP = 8;
export const MAX_ACTIVE_SEVERE_INCIDENTS = 1;
export const APPROACH_LOOKAHEAD_MILES = 80;

// FHWA-calibrated relative crash-risk multipliers by weather condition
export const WEATHER_CRASH_MULT = {
  clear: 1.00,
  partly_cloudy: 1.00,
  breezy: 1.15,
  light_rain: 1.50,
  light_fog: 1.80,
  high_wind: 2.00,
  heavy_rain: 2.40,
  dust_storm: 3.00,
  snow: 3.20,
  tule_fog: 3.50,
  flash_flood: 4.00,
  blizzard: 4.80,
};

export const INCIDENT_SEVERITY = {
  minor: {
    label: 'Minor Crash',
    speedMult: 0.78,
    closesRoad: false,
    minDurationMin: 25,
    maxDurationMin: 55,
    spillbackHops: 0,
  },
  major: {
    label: 'Major Crash',
    speedMult: 0.45,
    closesRoad: false,
    minDurationMin: 60,
    maxDurationMin: 150,
    spillbackHops: 2,
  },
  severe: {
    label: 'Severe Crash',
    speedMult: 0.00,
    closesRoad: true,
    minDurationMin: 90,
    maxDurationMin: 210,
    spillbackHops: 2,
  },
};

function isSevereWeatherType(weatherType) {
  return weatherType === 'tule_fog'
    || weatherType === 'snow'
    || weatherType === 'blizzard'
    || weatherType === 'flash_flood'
    || weatherType === 'dust_storm';
}

export function getTimeOfDayVolumeMult(simTimeMin) {
  const minOfDay = ((Math.floor(Number(simTimeMin) || 0) % 1440) + 1440) % 1440;
  const hour = minOfDay / 60;
  // AM / PM commute peaks
  if ((hour >= 7 && hour < 9.5) || (hour >= 16 && hour < 19)) return 1.80;
  // Overnight low volume
  if (hour >= 23 || hour < 5) return 0.45;
  return 1.00;
}

export function getEdgeCrashProbPer15Min(edge, simTimeMin) {
  if (!edge || edge.is_closed || edge.weather_closed || edge.incident_closed) return 0;
  const areaMult = edge.area_type === 'urban' ? 2.50 : 1.00;
  const wxType = edge.weather_type || 'clear';
  const wxMult = WEATHER_CRASH_MULT[wxType] ?? 1.00;
  const todMult = getTimeOfDayVolumeMult(simTimeMin);
  return Math.min(0.05, BASE_CRASH_PROB_PER_EDGE_15M * areaMult * wxMult * todMult);
}

function rollSeverity(weatherType, rng, allowSevere = true) {
  const r = rng();
  const severeProb = allowSevere ? (isSevereWeatherType(weatherType) ? 0.035 : 0.015) : 0.0;
  const majorProb = isSevereWeatherType(weatherType) ? 0.20 : 0.14;
  if (r < severeProb) return 'severe';
  if (r < severeProb + majorProb) return 'major';
  return 'minor';
}

function randInt(min, max, rng) {
  return min + Math.floor(rng() * (max - min + 1));
}

export function applyIncidentsToGraph(roadGraph, events = []) {
  if (!roadGraph?.edges) return;
  for (const e of roadGraph.edges.values()) {
    e.incident_speed_mult = 1.0;
    e.incident_closed = false;
    e.incident_severity = null;
    e.incident_label = null;
    e.incident_end_min = null;
    e.incident_id = null;
  }
  for (const ev of events || []) {
    const e = roadGraph.edges.get(ev.edge_id);
    if (!e) continue;
    const def = INCIDENT_SEVERITY[ev.severity] || INCIDENT_SEVERITY.minor;
    e.incident_id = ev.id;
    e.incident_severity = ev.severity;
    e.incident_label = def.label;
    e.incident_end_min = ev.end_min;
    if (def.closesRoad) {
      e.incident_closed = true;
      e.incident_speed_mult = 0.0;
    } else {
      e.incident_closed = false;
      e.incident_speed_mult = def.speedMult;
    }
  }
}

export function getIncidentSpillbackSet(roadGraph, events = []) {
  const out = new Set();
  if (!roadGraph?.edges) return out;
  const incomingByNode = new Map();
  for (const e of roadGraph.edges.values()) {
    const key = `${e.highway}|${e.direction}|${e.to}`;
    if (!incomingByNode.has(key)) incomingByNode.set(key, []);
    incomingByNode.get(key).push(e);
  }
  for (const ev of events || []) {
    const def = INCIDENT_SEVERITY[ev.severity];
    if (!def || def.spillbackHops <= 0) continue;
    const startEdge = roadGraph.edges.get(ev.edge_id);
    if (!startEdge) continue;
    let frontier = [startEdge];
    for (let h = 0; h < def.spillbackHops; h++) {
      const nextFrontier = [];
      for (const cur of frontier) {
        const key = `${cur.highway}|${cur.direction}|${cur.from}`;
        const prevEdges = incomingByNode.get(key) || [];
        for (const pe of prevEdges) {
          if (!out.has(pe.id) && pe.id !== startEdge.id) {
            out.add(pe.id);
            nextFrontier.push(pe);
          }
        }
      }
      frontier = nextFrontier;
    }
  }
  return out;
}

export function exportIncidentsSnapshot(events = [], tickMin = 0, alertedKeys = []) {
  return {
    last_tick_min: tickMin,
    events: (events || []).map((ev) => ({ ...ev })),
    alerted_keys: Array.isArray(alertedKeys) ? alertedKeys.slice(-120) : [],
  };
}

/**
 * Advance NPC incidents to current simulation time in 15-minute steps.
 */
export function advanceIncidentsTo(roadGraph, savedState, simTimeMin, rng = Math.random) {
  const nowSim = Math.max(0, Number(simTimeMin) || 0);
  const currentTick = Math.floor(nowSim / INCIDENT_TICK_MIN) * INCIDENT_TICK_MIN;
  const prevTick = savedState?.last_tick_min != null ? Number(savedState.last_tick_min) : null;
  let events = Array.isArray(savedState?.events) ? savedState.events.map((e) => ({ ...e })) : [];
  const alertedKeys = Array.isArray(savedState?.alerted_keys) ? [...savedState.alerted_keys] : [];

  if (prevTick === currentTick && events.every((ev) => ev.end_min > nowSim)) {
    applyIncidentsToGraph(roadGraph, events);
    return { events, tickMin: currentTick, alertedKeys, changed: false };
  }

  let changed = false;
  // Expire cleared incidents
  const kept = events.filter((ev) => ev.end_min > currentTick);
  if (kept.length !== events.length) changed = true;
  events = kept;

  const activeEdgeIds = new Set(events.map((ev) => ev.edge_id));

  // Simulate at most 8 catch-up ticks if user jumped far forward
  const steps = prevTick == null
    ? 1
    : Math.min(8, Math.max(1, Math.floor((currentTick - prevTick) / INCIDENT_TICK_MIN)));

  const edgeList = roadGraph?.edges ? Array.from(roadGraph.edges.values()) : [];
  for (let s = 0; s < steps; s++) {
    const tickTime = currentTick - (steps - 1 - s) * INCIDENT_TICK_MIN;
    if (events.length >= MAX_ACTIVE_INCIDENTS_SAFETY_CAP) break;
    for (const edge of edgeList) {
      if (events.length >= MAX_ACTIVE_INCIDENTS_SAFETY_CAP) break;
      if (activeEdgeIds.has(edge.id)) continue;
      if (edge.is_closed || edge.weather_closed || edge.incident_closed) continue;

      const prob = getEdgeCrashProbPer15Min(edge, tickTime);
      if (prob <= 0 || rng() >= prob) continue;

      const severeCount = events.filter((x) => x.severity === 'severe').length;
      const severity = rollSeverity(edge.weather_type || 'clear', rng, severeCount < MAX_ACTIVE_SEVERE_INCIDENTS);
      const def = INCIDENT_SEVERITY[severity];
      const dur = randInt(def.minDurationMin, def.maxDurationMin, rng);
      const ev = {
        id: `INC-${tickTime}-${edge.id}`,
        edge_id: edge.id,
        highway: edge.highway,
        direction: edge.direction,
        severity,
        label: def.label,
        weather_type: edge.weather_type || 'clear',
        start_min: tickTime,
        end_min: tickTime + dur,
      };
      events.push(ev);
      activeEdgeIds.add(edge.id);
      changed = true;
    }
  }

  applyIncidentsToGraph(roadGraph, events);
  return { events, tickMin: currentTick, alertedKeys, changed };
}

function getClosureInfo(edge) {
  if (!edge) return null;
  if (edge.incident_closed) {
    return {
      closureKey: edge.incident_id || `INC:${edge.id}`,
      kind: 'crash',
      label: edge.incident_label || 'Severe Crash',
      end_min: edge.incident_end_min ?? null,
    };
  }
  if (edge.weather_closed) {
    return {
      closureKey: `WX:${edge.weather_type || 'severe'}:${edge.id}`,
      kind: 'weather',
      label: edge.weather_label || 'Severe Weather',
      end_min: null,
    };
  }
  if (edge.is_closed) {
    return {
      closureKey: `RW:${edge.id}`,
      kind: 'roadwork',
      label: 'Full Closure',
      end_min: edge.roadwork_end_min ?? null,
    };
  }
  return null;
}

/**
 * Evaluate active dispatch tractors against live closures on the road graph.
 * Returns:
 * - statusByTractor: Map<tractorId, { status: 'trapped'|'holding'|'detouring', highway, direction, reason, end_min, closureKey }>
 * - newAlerts: array of { alertKey, tractorLabel, status, highway, direction, reason, end_min }
 */
export function evaluateDispatchClosures(roadGraph, activeDispatches = [], simTimeMin = 0, existingAlertKeys = [], equipmentUnits = []) {
  const statusByTractor = new Map();
  const newAlerts = [];
  const alertedSet = new Set(Array.isArray(existingAlertKeys) ? existingAlertKeys : []);
  if (!roadGraph?.edges || !Array.isArray(activeDispatches)) {
    return { statusByTractor, newAlerts, updatedAlertKeys: Array.from(alertedSet) };
  }

  const nowSim = Number(simTimeMin) || 0;
  const pathCache = new Map();

  // Baseline open-graph route cache so we can locate where a truck currently is along its nominal corridor
  const getNominalPath = (orig, dest) => {
    const key = `${orig}->${dest}`;
    if (!pathCache.has(key)) {
      const openOverrides = {};
      for (const e of roadGraph.edges.values()) {
        openOverrides[e.id] = { is_closed: false, weather_closed: false, incident_closed: false };
      }
      try { pathCache.set(key, roadGraph.findShortestPath(orig, dest, { mode: 'time', edgeOverrides: openOverrides })); }
      catch { pathCache.set(key, null); }
    }
    return pathCache.get(key);
  };

  for (const plan of activeDispatches) {
    for (const leg of plan.trips || []) {
      const dep = leg.start_min != null ? Number(leg.start_min) : null;
      const arr = leg.arrive_min != null ? Number(leg.arrive_min) : null;
      if (dep == null || arr == null || arr <= dep) continue;
      if (nowSim < dep || nowSim >= arr) continue;

      const tid = leg.tractor_unit_id;
      const unit = equipmentUnits.find((u) => u.id === tid);
      const tractorLabel = unit?.unit_number || leg.tractor_unit_number || `Tractor #${tid}`;

      const nominal = getNominalPath(leg.origin_terminal, leg.destination_terminal);
      if (!nominal || !Array.isArray(nominal.edges) || nominal.edges.length === 0) continue;

      const frac = Math.min(1, Math.max(0, (nowSim - dep) / (arr - dep)));
      const traveledMi = nominal.distance_miles * frac;

      let cursor = Number(nominal.start_connector?.distance_mi || 0);
      let currentEdge = null;
      let aheadClosure = null;
      let prevEdgeToNode = null;

      for (const e of nominal.edges) {
        const live = roadGraph.edges.get(e.id) || e;
        const len = Math.max(0, Number(live.length_mi || 0));
        const eStart = cursor;
        const eEnd = cursor + len;
        if (traveledMi >= eStart && traveledMi <= eEnd) {
          currentEdge = live;
          prevEdgeToNode = live.from;
        } else if (eStart > traveledMi && eStart <= traveledMi + APPROACH_LOOKAHEAD_MILES && !aheadClosure) {
          const ci = getClosureInfo(live);
          if (ci) aheadClosure = { edge: live, info: ci };
        }
        cursor = eEnd;
      }

      // Case 1: Already inside a closed segment -> TRAPPED (no U-turn past gate)
      const curClosure = getClosureInfo(currentEdge);
      if (curClosure) {
        const st = {
          status: 'trapped',
          highway: currentEdge.highway,
          direction: currentEdge.direction,
          reason: curClosure.label,
          end_min: curClosure.end_min,
          closureKey: curClosure.closureKey,
        };
        statusByTractor.set(tid, st);
        const alertKey = `${plan.plan_code}|${tid}|${curClosure.closureKey}`;
        if (!alertedSet.has(alertKey)) {
          alertedSet.add(alertKey);
          newAlerts.push({ alertKey, tractorLabel, ...st });
        }
        continue;
      }

      // Case 2: Approaching a closed segment -> compare Detour ETA vs Wait ETA
      if (aheadClosure) {
        const { edge: closedEdge, info: ci } = aheadClosure;
        const waitClosureMin = ci.end_min != null ? Math.max(15, ci.end_min - nowSim) : 120;
        const openOverrides = {};
        for (const e of roadGraph.edges.values()) {
          openOverrides[e.id] = { is_closed: false, weather_closed: false, incident_closed: false };
        }
        const fromNode = prevEdgeToNode || leg.origin_terminal;
        let detourRoute = null;
        let waitBaseRoute = null;
        try { detourRoute = roadGraph.findShortestPath(fromNode, leg.destination_terminal, { mode: 'time' }); } catch { detourRoute = null; }
        try { waitBaseRoute = roadGraph.findShortestPath(fromNode, leg.destination_terminal, { mode: 'time', edgeOverrides: openOverrides }); } catch { waitBaseRoute = null; }

        const canDetour = Boolean(detourRoute && detourRoute.travel_minutes != null && Number.isFinite(detourRoute.travel_minutes));
        const waitTotalMin = (waitBaseRoute?.travel_minutes ?? 120) + waitClosureMin;
        const pickDetour = canDetour && detourRoute.travel_minutes <= waitTotalMin;

        const st = {
          status: pickDetour ? 'detouring' : 'holding',
          highway: closedEdge.highway,
          direction: closedEdge.direction,
          reason: ci.label,
          end_min: ci.end_min,
          closureKey: ci.closureKey,
        };
        statusByTractor.set(tid, st);
        const alertKey = `${plan.plan_code}|${tid}|${ci.closureKey}`;
        if (!alertedSet.has(alertKey)) {
          alertedSet.add(alertKey);
          newAlerts.push({ alertKey, tractorLabel, ...st });
        }
      }
    }
  }

  return {
    statusByTractor,
    newAlerts,
    updatedAlertKeys: Array.from(alertedSet).slice(-120),
  };
}
