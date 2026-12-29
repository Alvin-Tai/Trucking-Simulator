/**
 * V5.1.0 Real-Time 15-Minute Traffic State Machine (Markov Chain).
 *
 * - Updates every directed highway edge independently every 15 sim minutes.
 * - States: clear (1.0x), slow (0.65x), congested (0.35x).
 * - Diurnal + weekday/weekend + area_type (urban/suburban/rural) profiles.
 * - Fast steady-state jump for large clock skips (+1d / +1w / +1mo) so UI stays instant.
 * - Compact persistence snapshot stores only non-clear edges.
 */

export const TRAFFIC_TICK_MINUTES = 15;

export const TRAFFIC_SPEED_MULT = {
  clear: 1.0,
  slow: 0.65,
  congested: 0.35
};

export const TRAFFIC_COLORS = {
  clear: '#22c55e',
  slow: '#eab308',
  congested: '#ef4444',
  closed: '#64748b'
};

const STATE_RANK = { clear: 0, slow: 1, congested: 2 };

export function worseTrafficState(a, b) {
  const sa = a || 'clear';
  const sb = b || 'clear';
  return (STATE_RANK[sa] || 0) >= (STATE_RANK[sb] || 0) ? sa : sb;
}

/**
 * Determine traffic period from simulation time (minutes since Mon Jan 1 00:00).
 * Matches clockService.js calendar: 0=Mon .. 5=Sat, 6=Sun.
 */
export function getTrafficPeriod(simTimeMin) {
  const totalMin = Math.max(0, Math.floor(Number(simTimeMin) || 0));
  const absDay = Math.floor(totalMin / 1440);
  const weekday = absDay % 7; // 0=Mon..6=Sun
  const isWeekend = weekday >= 5;
  const minOfDay = totalMin % 1440;
  const hour = minOfDay / 60;

  if (hour >= 22 || hour < 7) return 'night';
  if (isWeekend) return hour >= 11 && hour < 19 ? 'weekend_mid' : 'offpeak';
  if (hour >= 7 && hour < 9.5) return 'am_peak';
  if (hour >= 16 && hour < 19) return 'pm_peak';
  return 'offpeak';
}

// Target steady-state probabilities [P(clear), P(slow), P(congested)]
const STEADY_TABLE = {
  urban: {
    night:       [0.94, 0.05, 0.01],
    offpeak:     [0.64, 0.27, 0.09],
    weekend_mid: [0.58, 0.30, 0.12],
    am_peak:     [0.28, 0.42, 0.30],
    pm_peak:     [0.22, 0.40, 0.38]
  },
  suburban: {
    night:       [0.96, 0.035, 0.005],
    offpeak:     [0.78, 0.18, 0.04],
    weekend_mid: [0.72, 0.22, 0.06],
    am_peak:     [0.52, 0.34, 0.14],
    pm_peak:     [0.46, 0.36, 0.18]
  },
  rural: {
    night:       [0.985, 0.012, 0.003],
    offpeak:     [0.94, 0.05, 0.01],
    weekend_mid: [0.91, 0.075, 0.015],
    am_peak:     [0.90, 0.08, 0.02],
    pm_peak:     [0.88, 0.095, 0.025]
  }
};

// Markov inertia: higher values keep traffic smoother across 15-min ticks
const INERTIA_BY_STATE = {
  clear: 0.72,
  slow: 0.56,
  congested: 0.62
};

function sampleSteady(probs, rng) {
  const r = rng();
  if (r < probs[0]) return 'clear';
  if (r < probs[0] + probs[1]) return 'slow';
  return 'congested';
}

function getTargetProbs(areaType, period, direction) {
  const area = STEADY_TABLE[areaType] ? areaType : 'rural';
  const base = STEADY_TABLE[area][period] || STEADY_TABLE.rural.offpeak;
  // Subtle directional asymmetry during weekday peaks so NB/SB or EB/WB diverge naturally
  if (area === 'rural' || (period !== 'am_peak' && period !== 'pm_peak')) return base;
  const shift = direction === 'SB' || direction === 'WB' ? 0.05 : -0.05;
  const signed = period === 'am_peak' ? shift : -shift;
  const pClear = Math.max(0.08, Math.min(0.95, base[0] - signed));
  const pCong = Math.max(0.02, Math.min(0.65, base[2] + signed * 0.7));
  const pSlow = Math.max(0.05, 1 - pClear - pCong);
  return [pClear, pSlow, pCong];
}

function stepEdgeState(currentState, areaType, period, direction, rng) {
  const cur = TRAFFIC_SPEED_MULT[currentState] ? currentState : 'clear';
  const stayProb = INERTIA_BY_STATE[cur] ?? 0.65;
  if (rng() < stayProb) return cur;
  const target = getTargetProbs(areaType, period, direction);
  return sampleSteady(target, rng);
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

export function jumpTrafficToSteadyState(roadGraph, simTimeMin, rng = Math.random) {
  if (!roadGraph?.edges) return { changed: false, tickMin: 0 };
  const tickMin = Math.floor(Math.max(0, Number(simTimeMin) || 0) / TRAFFIC_TICK_MINUTES) * TRAFFIC_TICK_MINUTES;
  const period = getTrafficPeriod(tickMin);
  for (const e of roadGraph.edges.values()) {
    const probs = getTargetProbs(e.area_type, period, e.direction);
    applyEdgeState(e, sampleSteady(probs, rng));
  }
  return { changed: true, tickMin, period, mode: 'steady_jump' };
}

/**
 * Advance roadGraph traffic from saved lastTickMin to current simTimeMin.
 * - 0 ticks elapsed: no-op.
 * - 1..4 ticks elapsed: step Markov chain smoothly tick-by-tick.
 * - >4 ticks elapsed (e.g. Skip +1d/+1w/+1mo): jump directly to target steady state.
 */
export function advanceTrafficTo(roadGraph, prevTickMin, simTimeMin, rng = Math.random) {
  if (!roadGraph?.edges) return { changed: false, tickMin: 0 };
  const targetTick = Math.floor(Math.max(0, Number(simTimeMin) || 0) / TRAFFIC_TICK_MINUTES) * TRAFFIC_TICK_MINUTES;
  if (prevTickMin == null || !Number.isFinite(Number(prevTickMin))) {
    return jumpTrafficToSteadyState(roadGraph, targetTick, rng);
  }
  const prevTick = Math.floor(Math.max(0, Number(prevTickMin)) / TRAFFIC_TICK_MINUTES) * TRAFFIC_TICK_MINUTES;
  const deltaTicks = Math.floor((targetTick - prevTick) / TRAFFIC_TICK_MINUTES);
  if (deltaTicks <= 0) {
    return { changed: false, tickMin: prevTick };
  }
  if (deltaTicks > 4) {
    return jumpTrafficToSteadyState(roadGraph, targetTick, rng);
  }
  let period = getTrafficPeriod(targetTick);
  for (let t = 1; t <= deltaTicks; t++) {
    period = getTrafficPeriod(prevTick + t * TRAFFIC_TICK_MINUTES);
    for (const e of roadGraph.edges.values()) {
      const nextState = stepEdgeState(e.traffic_state, e.area_type, period, e.direction, rng);
      applyEdgeState(e, nextState);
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
