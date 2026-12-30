import { getActiveHolidayContext } from './holidayService.js';
/**
 * V5.1.2 Real-Time 15-Minute Traffic State Machine (Caltrans PeMS / D7 Calibrated).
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
 * - Adds gentle spatial correlation along adjacent same-highway/direction segments so
 *   congestion clusters into realistic corridors rather than isolated checkerboard dots.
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

export function worseTrafficState(a, b) {
  const sa = a || 'clear';
  const sb = b || 'clear';
  return (STATE_RANK[sa] || 0) >= (STATE_RANK[sb] || 0) ? sa : sb;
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

function getDayFactor(simTimeMin) {
  const weekday = Math.floor(Math.max(0, Math.floor(Number(simTimeMin) || 0)) / 1440) % 7;
  if (weekday === 4) return 1.15; // Friday: Caltrans D7 most congested day
  if (weekday === 3) return 1.07; // Thursday: second highest
  if (weekday >= 5) return 0.90;  // Weekend softer baseline
  return 1.0;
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

function getTargetProbs(edge, period, dayFactor, neighborCongestedCount = 0, holidayTrafficMult = 1.0) {
  const area = STEADY_TABLE[edge.area_type] ? edge.area_type : 'rural';
  const base = STEADY_TABLE[area][period] || STEADY_TABLE.rural.offpeak;

  let pSlow = base[1];
  let pCong = base[2];

  // Apply day-of-week + urban hotspot multiplier
  let mult = (area === 'rural' ? 1.0 : dayFactor) * (Number(holidayTrafficMult) > 0 ? Number(holidayTrafficMult) : 1.0);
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

  // Mild directional asymmetry during weekday peaks
  let dirBias = 0;
  if (area !== 'rural' && (period === 'am_peak' || period === 'pm_peak')) {
    const inbound = edge.direction === 'SB' || edge.direction === 'WB';
    dirBias = period === 'am_peak' ? (inbound ? 0.04 : -0.04) : (inbound ? -0.04 : 0.04);
  }

  pSlow = Math.max(0.002, Math.min(0.58, pSlow * mult + dirBias * 0.5));
  pCong = Math.max(0.001, Math.min(0.52, pCong * mult + dirBias));

  // Gentle spatial clustering: adjacent congested segment on same highway/direction pulls neighbor slightly
  if (neighborCongestedCount > 0 && area !== 'rural') {
    const pull = Math.min(0.14, neighborCongestedCount * 0.08);
    pCong = Math.min(0.52, pCong + pull * 0.65);
    pSlow = Math.min(0.45, pSlow + pull * 0.35);
  }

  const pClear = Math.max(0.08, 1.0 - pSlow - pCong);
  const norm = pClear + pSlow + pCong;
  return [pClear / norm, pSlow / norm, pCong / norm];
}

function buildPrevCongestedLookup(roadGraph) {
  // Count congested upstream/downstream edges sharing (highway, direction, node)
  const congestedAtNode = new Map();
  for (const e of roadGraph.edges.values()) {
    if (e.traffic_state !== 'congested') continue;
    const kFrom = `${e.highway}|${e.direction}|${e.from}`;
    const kTo = `${e.highway}|${e.direction}|${e.to}`;
    congestedAtNode.set(kFrom, (congestedAtNode.get(kFrom) || 0) + 1);
    congestedAtNode.set(kTo, (congestedAtNode.get(kTo) || 0) + 1);
  }
  return congestedAtNode;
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
  const holidayTrafficMult = getActiveHolidayContext(Math.floor(tickMin / 1440)).trafficMult || 1.0;

  // Pass 1: independent baseline sample
  for (const e of roadGraph.edges.values()) {
    const spillBoost = spillbackEdgeIds?.has?.(e.id) ? 2 : 0;
    const probs = getTargetProbs(e, period, dayFactor, spillBoost, holidayTrafficMult);
    applyEdgeState(e, sampleSteady(probs, rng));
  }
  // Pass 2: 1 smoothing pass so urban congestion clusters naturally into corridors
  const lookup = buildPrevCongestedLookup(roadGraph);
  for (const e of roadGraph.edges.values()) {
    if (e.area_type === 'rural' || e.traffic_state === 'congested') continue;
    const nbr = (lookup.get(`${e.highway}|${e.direction}|${e.from}`) || 0)
              + (lookup.get(`${e.highway}|${e.direction}|${e.to}`) || 0);
    if (nbr > 0 && rng() < 0.28) {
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
    const holidayTrafficMult = getActiveHolidayContext(Math.floor(curMin / 1440)).trafficMult || 1.0;
    const lookup = buildPrevCongestedLookup(roadGraph);
    const nextStates = new Map();

    for (const [id, e] of roadGraph.edges.entries()) {
      const cur = TRAFFIC_SPEED_MULT[e.traffic_state] ? e.traffic_state : 'clear';
      const stayProb = INERTIA_BY_STATE[cur] ?? 0.65;
      if (rng() < stayProb) {
        nextStates.set(id, cur);
        continue;
      }
      const nbr = (lookup.get(`${e.highway}|${e.direction}|${e.from}`) || 0)
                + (lookup.get(`${e.highway}|${e.direction}|${e.to}`) || 0)
                - (cur === 'congested' ? 2 : 0);
      const spillBoost = spillbackEdgeIds?.has?.(id) ? 2 : 0;
      const probs = getTargetProbs(e, period, dayFactor, Math.max(0, nbr) + spillBoost, holidayTrafficMult);
      nextStates.set(id, sampleSteady(probs, rng));
    }
    for (const [id, e] of roadGraph.edges.entries()) {
      applyEdgeState(e, nextStates.get(id));
    }
  }
  return { changed: true, tickMin: targetTick, period, mode: 'markov_step', ticks: deltaTicks };
}

export function getTrafficSummary(roadGraph) {
  const counts = { clear: 0, slow: 0, congested: 0, closed: 0 };
  if (!roadGraph?.edges) return counts;
  for (const e of roadGraph.edges.values()) {
    if (e.is_closed) counts.closed += 1;
    else if (e.traffic_state === 'congested') counts.congested += 1;
    else if (e.traffic_state === 'slow') counts.slow += 1;
    else counts.clear += 1;
  }
  return counts;
}
