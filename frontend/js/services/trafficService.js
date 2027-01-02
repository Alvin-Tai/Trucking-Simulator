import { getActiveHolidayContext } from './holidayService.js';
/**
 * V6.3.0 Real-Time 10-Minute Traffic State Machine (Caltrans PeMS / D7 Calibrated).
 *
 * Calibrated against:
 * - Caltrans District 07 Mobility Performance Report:
 *     AM peak: 07:00–09:00 (peak 08:00), PM peak: 15:00–18:00 (peak 17:00),
 *     Fridays are most congested (followed by Thursdays),
 *     Weekend peak: 13:00–17:00 (peak 15:00),
 *     LA County severe delay concentrates on I-405 (21%), I-5 (15%), I-10 (11%).
 * - PeMS / INRIX benchmarks:
 *     LA peak severe congestion ~25–33% overall; SD/Sac/Riverside roughly half of LA;
 *     Rural Interstates (I-40, I-15 desert, I-5 Central Valley) are >96% free-flowing
 *     absent incidents/weather.
 * - V6.3.0 upgrades:
 *   1. Single-source-of-truth `getEffectiveEdgeSpeedInfo(edge)` shared by map line coloring,
 *      road popups, and `getTrafficSummary(roadGraph)` legend counts.
 *   2. Smooth continuous minute-of-day peak curve (`getPeakCurveFactor`) instead of abrupt
 *      hour-boundary step jumps.
 *   3. City-center tidal flow directionality toward/away from nearest CA metro core
 *      (replaces hard-coded SB/WB bias).
 *   4. Directional upstream queue spillback (up to 2 hops upstream along same highway/direction)
 *      seeded by bottlenecks, incidents, lane closures, and congested edges.
 */

export const TRAFFIC_TICK_MINUTES = 10;

export const TRAFFIC_SPEED_MULT = {
  clear: 1.0,
  slow: 0.65,
  congested: 0.35
};

export const TRAFFIC_COLORS = {
  clear: '#22c55e',
  slow: '#eab308',
  congested: '#ef4444',
  closed: '#64748b',
  emergencyClosed: '#991b1b'
};

const STATE_RANK = { clear: 0, slow: 1, congested: 2 };

// Real Caltrans D7 top bottleneck corridors receive a mild congestion weight multiplier
const HOTSPOT_HIGHWAYS = new Set(['I-405', 'I-10', 'I-710', 'SR-91', 'I-5', 'I-110']);

// Iconic Southern California freight bottlenecks (mild daytime/peak bump; never hard-locked red)
const BOTTLENECK_NODES = new Set([
  'CA_I710_LB_PORT',   // Port of Long Beach drayage surge
  'CA_I405_I710_LB',   // I-405 / I-710 Long Beach
  'CA_I405_I105_LAX',  // LAX / I-405
  'CA_I5_I10_DTLA',    // East LA interchange
  'CA_I110_I10_DTLA',  // DTLA I-110 / I-10
  'CA_SR91_I710_CMP',  // SR-91 / I-710 Compton
  'CA_SR91_I605_CER',  // SR-91 / I-605 Cerritos
  'CA_SR91_I15_COR'    // SR-91 / I-15 Corona crawl
]);

// High-volume Port of LB / LA drayage freight corridors (stay busy across weekday daytime)
const PORT_FREIGHT_NODES = new Set([
  'CA_I710_LB_PORT',
  'CA_I405_I710_LB',
  'CA_SR91_I710_CMP',
  'CA_I405_I105_LAX'
]);

// California metro cores used for vector-based tidal flow (AM inbound / PM outbound)
const METRO_CORES = [
  { id: 'LA',  lat: 34.0522, lng: -118.2437 },
  { id: 'LB',  lat: 33.7701, lng: -118.1937 },
  { id: 'SD',  lat: 32.7157, lng: -117.1611 },
  { id: 'SF',  lat: 37.7749, lng: -122.4194 },
  { id: 'OAK', lat: 37.8044, lng: -122.2712 },
  { id: 'SAC', lat: 38.5816, lng: -121.4944 },
  { id: 'FRS', lat: 36.7378, lng: -119.7871 },
  { id: 'STK', lat: 37.9577, lng: -121.2908 }
];

export function worseTrafficState(a, b) {
  const sa = a || 'clear';
  const sb = b || 'clear';
  return (STATE_RANK[sa] || 0) >= (STATE_RANK[sb] || 0) ? sa : sb;
}

/**
 * Single source of truth for effective edge speed, ratio, and display/legend classification.
 * Combines base traffic, work zone, weather, and incident multipliers consistently across
 * map line coloring, road popups, and Live Traffic legend counts.
 */
export function getEffectiveEdgeSpeedInfo(e) {
  if (!e) {
    return {
      mph: 55,
      baseSpeed: 55,
      effRatio: 1,
      state: 'clear',
      label: 'Free Flow',
      isClosed: false,
      isRwClosed: false,
      isEmergencyClosed: false
    };
  }
  const isEmergencyClosed = Boolean(e.incident_closed || e.weather_closed);
  const isRwClosed = Boolean(e.is_closed);
  const isClosed = isEmergencyClosed || isRwClosed;
  const baseSpeed = Math.max(1, Number(e.base_speed_mph || 55));

  if (isClosed) {
    return {
      mph: 0,
      baseSpeed,
      effRatio: 0,
      state: 'closed',
      label: isEmergencyClosed ? 'Closed' : 'Closed',
      isClosed: true,
      isRwClosed,
      isEmergencyClosed
    };
  }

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
  const state = (baseSt === 'congested' || effRatio < 0.55)
    ? 'congested'
    : ((baseSt === 'slow' || effRatio < 0.85) ? 'slow' : 'clear');
  const label = state === 'congested' ? 'Congested' : (state === 'slow' ? 'Slow' : 'Free Flow');

  return {
    mph,
    baseSpeed,
    effRatio,
    state,
    label,
    isClosed: false,
    isRwClosed: false,
    isEmergencyClosed: false
  };
}

/**
 * Determine traffic period & day-of-week factor from simulation time.
 * Calendar: 0=Mon .. 3=Thu, 4=Fri, 5=Sat, 6=Sun.
 */
export function getTrafficPeriod(simTimeMin) {
  const totalMin = Math.max(0, Math.floor(Number(simTimeMin) || 0));
  const absDay = Math.floor(totalMin / 1440);
  const weekday = absDay % 7;
  const isWeekend = weekday >= 5;
  const minOfDay = totalMin % 1440;
  const hour = minOfDay / 60;

  if (hour >= 22 || hour < 7) return 'night';
  if (isWeekend) return hour >= 13 && hour < 17 ? 'weekend_mid' : 'offpeak';
  if (hour >= 7 && hour < 9) return 'am_peak';
  if (hour >= 15 && hour < 18) return 'pm_peak';
  return 'offpeak';
}

/**
 * Smooth continuous minute-of-day ramp factor around peak hours (avoids abrupt step jumps).
 * Returns roughly 0.78 on peak shoulders up to 1.12 at peak center, 1.0 outside peak windows.
 */
export function getPeakCurveFactor(simTimeMin) {
  const totalMin = Math.max(0, Number(simTimeMin) || 0);
  const weekday = Math.floor(totalMin / 1440) % 7;
  const isWeekend = weekday >= 5;
  const hour = (totalMin % 1440) / 60;

  const smoothBell = (h, center, halfWidth) => {
    const d = Math.abs(h - center) / halfWidth;
    if (d >= 1) return 0;
    return 0.5 * (1 + Math.cos(Math.PI * d));
  };

  if (isWeekend) {
    if (hour >= 12.5 && hour <= 17.5) {
      return 0.85 + 0.25 * smoothBell(hour, 15.0, 2.5);
    }
    return 1.0;
  }
  if (hour >= 6.5 && hour <= 9.5) {
    return 0.80 + 0.30 * smoothBell(hour, 8.0, 1.5);
  }
  if (hour >= 14.5 && hour <= 18.5) {
    return 0.80 + 0.32 * smoothBell(hour, 16.75, 2.0);
  }
  return 1.0;
}

function getDayFactor(simTimeMin) {
  const weekday = Math.floor(Math.max(0, Math.floor(Number(simTimeMin) || 0)) / 1440) % 7;
  if (weekday === 4) return 1.15; // Friday: Caltrans D7 most congested day
  if (weekday === 3) return 1.07; // Thursday: second highest
  if (weekday >= 5) return 0.90;  // Weekend softer baseline
  return 1.0;
}

/**
 * Vector-based tidal congestion bias relative to the nearest CA metro core.
 * Morning peak adds bias when moving TOWARD the core; evening peak adds bias when moving AWAY.
 */
function getTidalBias(edge, period) {
  if (period !== 'am_peak' && period !== 'pm_peak') return 0;
  const coords = edge?.coords;
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  const [lat1, lng1] = coords[0];
  const [lat2, lng2] = coords[coords.length - 1];
  if (!Number.isFinite(lat1) || !Number.isFinite(lng1) || !Number.isFinite(lat2) || !Number.isFinite(lng2)) {
    return 0;
  }
  const midLat = (lat1 + lat2) * 0.5;
  const midLng = (lng1 + lng2) * 0.5;
  const cosLat = Math.cos(midLat * Math.PI / 180);

  let nearest = null;
  let bestDist2 = Infinity;
  for (const core of METRO_CORES) {
    const dy = (core.lat - midLat) * 69.0;
    const dx = (core.lng - midLng) * 69.0 * cosLat;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      nearest = { dx, dy };
    }
  }
  // Only apply tidal bias within ~55 miles of a metro core
  if (!nearest || bestDist2 > 55 * 55 || bestDist2 < 1.0) return 0;

  const segDy = (lat2 - lat1) * 69.0;
  const segDx = (lng2 - lng1) * 69.0 * cosLat;
  const segLen = Math.hypot(segDx, segDy);
  if (segLen < 0.05) return 0;
  const coreLen = Math.sqrt(bestDist2);
  const cosAngle = (segDx * nearest.dx + segDy * nearest.dy) / (segLen * coreLen);

  // Inbound (+1) during AM peak, Outbound (-1) during PM peak
  const tidalSign = period === 'am_peak' ? cosAngle : -cosAngle;
  return tidalSign * 0.045;
}

// Calibrated steady-state probabilities [P(clear), P(slow), P(congested)]
const STEADY_TABLE = {
  urban: {
    night:       [0.96,  0.035, 0.005],
    offpeak:     [0.72,  0.22,  0.06],
    weekend_mid: [0.66,  0.24,  0.10],
    am_peak:     [0.42,  0.36,  0.22],
    pm_peak:     [0.34,  0.38,  0.28]
  },
  suburban: {
    night:       [0.975, 0.022, 0.003],
    offpeak:     [0.84,  0.135, 0.025],
    weekend_mid: [0.80,  0.16,  0.04],
    am_peak:     [0.64,  0.26,  0.10],
    pm_peak:     [0.58,  0.29,  0.13]
  },
  rural: {
    night:       [0.995, 0.004, 0.001],
    offpeak:     [0.975, 0.023, 0.002],
    weekend_mid: [0.955, 0.040, 0.005],
    am_peak:     [0.965, 0.032, 0.003],
    pm_peak:     [0.960, 0.036, 0.004]
  }
};

// Higher inertia keeps traffic smooth across 10-min ticks without flickering
const INERTIA_BY_STATE = {
  clear: 0.84,
  slow: 0.68,
  congested: 0.72
};

function sampleSteady(probs, rng) {
  const r = rng();
  if (r < probs[0]) return 'clear';
  if (r < probs[0] + probs[1]) return 'slow';
  return 'congested';
}

function getTargetProbs(edge, period, dayFactor, upstreamSpillScore = 0, holidayTrafficMult = 1.0, peakCurveFactor = 1.0) {
  const area = STEADY_TABLE[edge.area_type] ? edge.area_type : 'rural';
  const base = STEADY_TABLE[area][period] || STEADY_TABLE.rural.offpeak;

  let pSlow = base[1];
  let pCong = base[2];

  // Apply day-of-week + smooth peak envelope + holiday + urban hotspot multiplier
  let mult = (area === 'rural' ? 1.0 : (dayFactor * peakCurveFactor))
    * (Number(holidayTrafficMult) > 0 ? Number(holidayTrafficMult) : 1.0);
  if (area === 'urban' && (period === 'am_peak' || period === 'pm_peak') && HOTSPOT_HIGHWAYS.has(edge.highway)) {
    mult *= 1.18;
  }
  const touchesPortFreight = PORT_FREIGHT_NODES.has(edge.from) || PORT_FREIGHT_NODES.has(edge.to);
  const touchesBottleneck = BOTTLENECK_NODES.has(edge.from) || BOTTLENECK_NODES.has(edge.to);
  if (touchesPortFreight && period !== 'night') {
    if (period === 'weekend_mid') mult *= 1.25;
    else if (period === 'am_peak' || period === 'pm_peak') mult *= 2.15;
    else mult *= 1.75; // Persistent weekday drayage congestion around Port of LB / I-710
  } else if (touchesBottleneck && period !== 'night') {
    mult *= (period === 'am_peak' || period === 'pm_peak') ? 1.22 : 1.12;
  }

  // Vector-based tidal directionality toward/away from nearest CA metro core
  const dirBias = area !== 'rural' ? getTidalBias(edge, period) : 0;

  pSlow = Math.max(0.002, Math.min(0.58, pSlow * mult + dirBias * 0.5));
  pCong = Math.max(0.001, Math.min(0.52, pCong * mult + dirBias));

  // Directional upstream queue spillback (strictly behind bottlenecks/incidents/congested edges)
  if (upstreamSpillScore > 0) {
    const pull = Math.min(0.28, upstreamSpillScore * (area === 'rural' ? 0.045 : 0.09));
    pCong = Math.min(0.56, pCong + pull * 0.65);
    pSlow = Math.min(0.48, pSlow + pull * 0.35);
  }

  const pClear = Math.max(0.08, 1.0 - pSlow - pCong);
  const norm = pClear + pSlow + pCong;
  return [pClear / norm, pSlow / norm, pCong / norm];
}

/**
 * Build directional upstream spillback map (edge.id -> score).
 * Propagates up to 2 hops strictly UPSTREAM along same (highway, direction):
 *   downstream edge.from === upstream edge.to
 */
function buildUpstreamSpillbackMap(roadGraph, spillbackEdgeIds = null) {
  const scores = new Map();
  const byDirToNode = new Map();
  const seeds = [];

  for (const e of roadGraph.edges.values()) {
    const key = `${e.highway}|${e.direction}|${e.to}`;
    if (!byDirToNode.has(key)) byDirToNode.set(key, []);
    byDirToNode.get(key).push(e);

    const isSeed = e.traffic_state === 'congested'
      || e.is_closed
      || e.incident_closed
      || Boolean(e.incident_label)
      || e.roadwork_type === 'lane_closure'
      || Boolean(spillbackEdgeIds?.has?.(e.id));
    if (isSeed) seeds.push(e);
  }

  for (const seed of seeds) {
    const hop1 = byDirToNode.get(`${seed.highway}|${seed.direction}|${seed.from}`) || [];
    for (const u1 of hop1) {
      if (u1.id === seed.id) continue;
      scores.set(u1.id, Math.max(scores.get(u1.id) || 0, 2.0));
      const hop2 = byDirToNode.get(`${u1.highway}|${u1.direction}|${u1.from}`) || [];
      for (const u2 of hop2) {
        if (u2.id === seed.id || u2.id === u1.id) continue;
        scores.set(u2.id, Math.max(scores.get(u2.id) || 0, 1.0));
      }
    }
  }
  return scores;
}

function applyEdgeState(edge, state) {
  edge.traffic_state = TRAFFIC_SPEED_MULT[state] ? state : 'clear';
  edge.speed_multiplier = TRAFFIC_SPEED_MULT[edge.traffic_state];
}

export function exportTrafficSnapshot(roadGraph, lastTickMin) {
  const states = {};
  if (roadGraph?.edges) {
    for (const [id, e] of roadGraph.edges.entries()) {
      if (e.traffic_state && e.traffic_state !== 'clear') {
        states[id] = e.traffic_state;
      }
    }
  }
  return {
    last_tick_min: Number.isFinite(Number(lastTickMin)) ? Math.floor(Number(lastTickMin)) : 0,
    states
  };
}

export function applyTrafficSnapshot(roadGraph, snapshot) {
  if (!roadGraph?.edges) return;
  const states = snapshot?.states || {};
  for (const [id, e] of roadGraph.edges.entries()) {
    applyEdgeState(e, states[id] || 'clear');
  }
}

export function jumpTrafficToSteadyState(roadGraph, simTimeMin, rng = Math.random, spillbackEdgeIds = null) {
  if (!roadGraph?.edges) return { changed: false, tickMin: 0 };
  const tickMin = Math.floor(Math.max(0, Number(simTimeMin) || 0) / TRAFFIC_TICK_MINUTES) * TRAFFIC_TICK_MINUTES;
  const period = getTrafficPeriod(tickMin);
  const dayFactor = getDayFactor(tickMin);
  const peakCurveFactor = getPeakCurveFactor(tickMin);
  const holidayTrafficMult = getActiveHolidayContext(Math.floor(tickMin / 1440)).trafficMult || 1.0;

  // Pass 1: independent baseline sample with smooth peak curve & metro tidal flow
  for (const e of roadGraph.edges.values()) {
    const spillScore = spillbackEdgeIds?.has?.(e.id) ? 2.0 : 0;
    const probs = getTargetProbs(e, period, dayFactor, spillScore, holidayTrafficMult, peakCurveFactor);
    applyEdgeState(e, sampleSteady(probs, rng));
  }
  // Pass 2: directional upstream queue spillback (2-hop decaying pull behind bottlenecks/incidents)
  const spillMap = buildUpstreamSpillbackMap(roadGraph, spillbackEdgeIds);
  for (const e of roadGraph.edges.values()) {
    if (e.area_type === 'rural' || e.traffic_state === 'congested') continue;
    const sc = spillMap.get(e.id) || 0;
    if (sc <= 0) continue;
    const pBump = sc >= 2.0 ? 0.34 : 0.16;
    if (rng() < pBump) {
      applyEdgeState(e, e.traffic_state === 'clear' ? 'slow' : 'congested');
    }
  }
  return { changed: true, tickMin, period, mode: 'steady_jump' };
}

export function advanceTrafficTo(roadGraph, prevTickMin, simTimeMin, rng = Math.random, spillbackEdgeIds = null) {
  if (!roadGraph?.edges) return { changed: false, tickMin: 0 };
  const targetTick = Math.floor(Math.max(0, Number(simTimeMin) || 0) / TRAFFIC_TICK_MINUTES) * TRAFFIC_TICK_MINUTES;
  if (prevTickMin == null || !Number.isFinite(Number(prevTickMin))) {
    return jumpTrafficToSteadyState(roadGraph, targetTick, rng, spillbackEdgeIds);
  }
  const prevTick = Math.floor(Math.max(0, Number(prevTickMin)) / TRAFFIC_TICK_MINUTES) * TRAFFIC_TICK_MINUTES;
  const deltaTicks = Math.floor((targetTick - prevTick) / TRAFFIC_TICK_MINUTES);
  if (deltaTicks <= 0) {
    return { changed: false, tickMin: prevTick };
  }
  if (deltaTicks > 4) {
    return jumpTrafficToSteadyState(roadGraph, targetTick, rng, spillbackEdgeIds);
  }

  let period = getTrafficPeriod(targetTick);
  for (let t = 1; t <= deltaTicks; t++) {
    const curMin = prevTick + t * TRAFFIC_TICK_MINUTES;
    period = getTrafficPeriod(curMin);
    const dayFactor = getDayFactor(curMin);
    const peakCurveFactor = getPeakCurveFactor(curMin);
    const holidayTrafficMult = getActiveHolidayContext(Math.floor(curMin / 1440)).trafficMult || 1.0;
    const spillMap = buildUpstreamSpillbackMap(roadGraph, spillbackEdgeIds);
    const nextStates = new Map();

    for (const [id, e] of roadGraph.edges.entries()) {
      const cur = TRAFFIC_SPEED_MULT[e.traffic_state] ? e.traffic_state : 'clear';
      const stayProb = INERTIA_BY_STATE[cur] ?? 0.65;
      if (rng() < stayProb) {
        nextStates.set(id, cur);
        continue;
      }
      const spillScore = Math.max(spillMap.get(id) || 0, spillbackEdgeIds?.has?.(id) ? 2.0 : 0);
      const probs = getTargetProbs(e, period, dayFactor, spillScore, holidayTrafficMult, peakCurveFactor);
      nextStates.set(id, sampleSteady(probs, rng));
    }
    for (const [id, e] of roadGraph.edges.entries()) {
      applyEdgeState(e, nextStates.get(id));
    }
  }
  return { changed: true, tickMin: targetTick, period, mode: 'markov_step', ticks: deltaTicks };
}

/**
 * Returns Live Traffic summary counts using the exact same effective speed ratio
 * as map line coloring and road popups (weather + incident + roadwork included).
 */
/**
 * V7.4.5 Time-Dependent predictive speed multiplier for a road edge at a future arrival time.
 * Uses the same Caltrans-calibrated diurnal bell curves, day-of-week, holiday, and tidal bias
 * as the live traffic state machine (expected value over [clear, slow, congested]).
 */
export function getPredictedSpeedMultiplier(edge, arrivalSimTimeMin) {
  if (!edge) return 1.0;
  const t = Math.max(0, Number(arrivalSimTimeMin) || 0);
  const period = getTrafficPeriod(t);
  const dayFactor = getDayFactor(t);
  const peakCurveFactor = getPeakCurveFactor(t);
  const holidayTrafficMult = getActiveHolidayContext(Math.floor(t / 1440)).trafficMult || 1.0;
  const probs = getTargetProbs(edge, period, dayFactor, 0, holidayTrafficMult, peakCurveFactor);
  const expected = probs[0] * TRAFFIC_SPEED_MULT.clear + probs[1] * TRAFFIC_SPEED_MULT.slow + probs[2] * TRAFFIC_SPEED_MULT.congested;
  return Math.max(0.35, Math.min(1.0, expected));
}

export function getTrafficSummary(roadGraph) {
  const counts = { clear: 0, slow: 0, congested: 0, closed: 0, emergencyClosed: 0 };
  if (!roadGraph?.edges) return counts;
  for (const e of roadGraph.edges.values()) {
    const info = getEffectiveEdgeSpeedInfo(e);
    if (info.isEmergencyClosed) counts.emergencyClosed += 1;
    else if (info.isRwClosed) counts.closed += 1;
    else if (info.state === 'congested') counts.congested += 1;
    else if (info.state === 'slow') counts.slow += 1;
    else counts.clear += 1;
  }
  return counts;
}
