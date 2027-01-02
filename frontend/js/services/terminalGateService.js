/**
 * V7.4.2 Dynamic Terminal Gate Queue & Operating Hours Service
 * - Updates on the exact same 10-minute cadence as live highway traffic (trafficService.js).
 * - Separates Street/Gate Queue Wait (queue_wait_min) from inside-terminal
 *   check-in/dock operations (base_dock_minutes + minutes_per_pallet) to avoid double counting.
 * - Calibrated to real California freight benchmarks:
 *   * Marine Container Ports (LB, OAK): dual-shift gates (Day 07:00-17:00, Night 18:00-03:00;
 *     17:00-18:00 shift change & 03:00-07:00 closed). Street wait: off-peak ~10-25m, peak ~30-75m+.
 *   * Inland Distribution Hubs (LA, SD, SF, SAC, STK, FRS): 24/7 operations.
 *     Gate wait: overnight 0-5m, off-peak 5-12m, peak 12-28m (up to ~35m at LA/STK).
 * - Uses physical inertia (EMA + ±10m max step per 10-min tick) so queues evolve smoothly.
 */

import { getActiveHolidayContext } from './holidayService.js';

export const TERMINAL_QUEUE_TICK_MINUTES = 10;
export const MAX_QUEUE_STEP_PER_TICK_MIN = 10;

// Minutes past midnight (0..1439)
export const TERMINAL_PROFILES = {
  LB: {
    kind: 'port',
    alwaysOpen: false,
    hoursLabel: 'Day 07:00–17:00 · Night 18:00–03:00',
    windows: [[420, 1020], [1080, 1440], [0, 180]], // 07:00-17:00, 18:00-03:00
    shiftChangeWindows: [[1020, 1080]],            // 17:00-18:00
    baseOffPeak: 14,
    basePeak: 42,
    maxWait: 110,
    scale: 1.15,
  },
  OAK: {
    kind: 'port',
    alwaysOpen: false,
    hoursLabel: 'Day 07:00–17:00 · Night 18:00–03:00',
    windows: [[420, 1020], [1080, 1440], [0, 180]],
    shiftChangeWindows: [[1020, 1080]],
    baseOffPeak: 11,
    basePeak: 34,
    maxWait: 95,
    scale: 1.0,
  },
  LA: {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 8,
    basePeak: 22,
    maxWait: 40,
    scale: 1.15,
  },
  STK: {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 7,
    basePeak: 18,
    maxWait: 35,
    scale: 1.05,
  },
  SAC: {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 5,
    basePeak: 15,
    maxWait: 30,
    scale: 0.95,
  },
  SF: {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 6,
    basePeak: 17,
    maxWait: 32,
    scale: 1.0,
  },
  SD: {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 5,
    basePeak: 14,
    maxWait: 28,
    scale: 0.92,
  },
  FRS: {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 4,
    basePeak: 12,
    maxWait: 25,
    scale: 0.85,
  },
};

export const ALL_TERMINAL_CODES = Object.keys(TERMINAL_PROFILES);

export function getTerminalOperatingInfo(code) {
  const key = String(code || '').toUpperCase();
  const prof = TERMINAL_PROFILES[key] || {
    kind: 'inland',
    alwaysOpen: true,
    hoursLabel: '24/7',
    baseOffPeak: 5,
    basePeak: 15,
    maxWait: 30,
    scale: 1.0,
  };
  return {
    code: key,
    isPort: prof.kind === 'port',
    alwaysOpen: Boolean(prof.alwaysOpen),
    hoursLabel: prof.hoursLabel,
    kindLabel: prof.kind === 'port' ? 'Marine Port Hub' : 'Inland Hub',
  };
}

function minuteOfDay(simTimeMin) {
  const m = Number(simTimeMin) || 0;
  return ((Math.floor(m) % 1440) + 1440) % 1440;
}

function isInWindows(minOfDay, windows = []) {
  for (const [s, e] of windows) {
    if (minOfDay >= s && minOfDay < e) return true;
  }
  return false;
}

/**
 * Compute live gate open/closed/shift-change state for a terminal at simTimeMin.
 */
export function getTerminalGateStatus(code, simTimeMin = 0) {
  const key = String(code || '').toUpperCase();
  const prof = TERMINAL_PROFILES[key];
  if (!prof || prof.alwaysOpen) {
    return {
      code: key,
      isOpen: true,
      state: 'open',
      label: 'Open',
      hoursLabel: prof?.hoursLabel || '24/7',
      nextOpenMin: null,
      isPort: false,
    };
  }

  const now = Math.max(0, Math.floor(Number(simTimeMin) || 0));
  const dayStart = Math.floor(now / 1440) * 1440;
  const tod = minuteOfDay(now);

  if (isInWindows(tod, prof.windows)) {
    return {
      code: key,
      isOpen: true,
      state: 'open',
      label: 'Open',
      hoursLabel: prof.hoursLabel,
      nextOpenMin: null,
      isPort: true,
    };
  }

  const isShiftChange = isInWindows(tod, prof.shiftChangeWindows);
  // Find next open minute (today or tomorrow)
  let nextOpenMin = null;
  if (tod >= 180 && tod < 420) nextOpenMin = dayStart + 420;       // 07:00 today
  else if (tod >= 1020 && tod < 1080) nextOpenMin = dayStart + 1080; // 18:00 today
  else nextOpenMin = dayStart + 1440 + 420;                          // 07:00 tomorrow

  return {
    code: key,
    isOpen: false,
    state: isShiftChange ? 'shift_change' : 'closed',
    label: isShiftChange ? 'Shift Change (Closed)' : 'Closed',
    hoursLabel: prof.hoursLabel,
    nextOpenMin,
    isPort: true,
  };
}

/**
 * If a timestamp lands while a terminal gate is closed, snap it forward to next open minute.
 */
export function snapMinToOpenGate(code, simTimeMin = 0) {
  const st = getTerminalGateStatus(code, simTimeMin);
  if (st.isOpen || st.nextOpenMin == null) return Math.round(Number(simTimeMin) || 0);
  return st.nextOpenMin;
}

export function getTerminalQueueLevel(waitMin, isOpen = true) {
  if (!isOpen) return { level: 'closed', label: 'Closed', badgeCls: 'badge-warn' };
  const w = Math.max(0, Number(waitMin) || 0);
  if (w > 25) return { level: 'congested', label: 'Congested', badgeCls: 'badge-danger' };
  if (w > 10) return { level: 'moderate', label: 'Moderate', badgeCls: 'badge-warn' };
  return { level: 'clear', label: 'Clear', badgeCls: 'badge-ok' };
}

function getDayFactor(simTimeMin) {
  const absDay = Math.floor(Math.max(0, Number(simTimeMin) || 0) / 1440);
  // Game epoch Day 0 = Mon Jan 1 -> 0..4 weekday, 5..6 weekend
  const dow = absDay % 7;
  if (dow === 5) return 0.72;
  if (dow === 6) return 0.62;
  return 1.0;
}

function getDiurnalFactor(prof, simTimeMin) {
  const tod = minuteOfDay(simTimeMin);
  const h = tod / 60;
  if (prof.kind === 'port') {
    // Morning gate rush (07:00-10:30), afternoon wave (13:30-16:45), night gate lighter
    if (h >= 7 && h < 10.5) return 1.0;
    if (h >= 13.5 && h < 17) return 0.92;
    if (h >= 10.5 && h < 13.5) return 0.68;
    if (h >= 18 && h < 22) return 0.58;
    return 0.42;
  }
  // Inland hub: morning (06:00-09:30) and late afternoon (14:30-18:30) dock peaks
  if (h >= 6 && h < 9.5) return 0.95;
  if (h >= 14.5 && h < 18.5) return 1.0;
  if (h >= 9.5 && h < 14.5) return 0.55;
  if (h >= 18.5 && h < 22) return 0.45;
  return 0.18;
}

function computeTargetQueueMin(code, simTimeMin, rng = Math.random) {
  const prof = TERMINAL_PROFILES[code];
  if (!prof) return 0;
  const gate = getTerminalGateStatus(code, simTimeMin);
  if (!gate.isOpen) return 0;

  const diurnal = getDiurnalFactor(prof, simTimeMin);
  const dayFactor = getDayFactor(simTimeMin);
  const absDay = Math.floor(Math.max(0, Number(simTimeMin) || 0) / 1440);
  const holidayMult = getActiveHolidayContext(absDay)?.trafficMult || 1.0;
  const base = prof.baseOffPeak + (prof.basePeak - prof.baseOffPeak) * diurnal;
  const jitter = 0.8 + rng() * 0.4; // ±20% real-world variance
  const raw = base * dayFactor * holidayMult * prof.scale * jitter;
  return Math.max(0, Math.min(prof.maxWait, Math.round(raw)));
}

/**
 * Initialize or advance all terminal queues in 10-minute steps with smooth physical inertia.
 */
export function advanceTerminalQueuesTo(prevSnapshot, simTimeMin = 0, rng = Math.random) {
  const targetTick = Math.floor(Math.max(0, Number(simTimeMin) || 0) / TERMINAL_QUEUE_TICK_MINUTES) * TERMINAL_QUEUE_TICK_MINUTES;
  const prevTick = prevSnapshot && Number.isFinite(Number(prevSnapshot.last_tick_min))
    ? Math.floor(Math.max(0, Number(prevSnapshot.last_tick_min)) / TERMINAL_QUEUE_TICK_MINUTES) * TERMINAL_QUEUE_TICK_MINUTES
    : null;

  if (prevTick != null && targetTick <= prevTick && prevSnapshot?.queues) {
    return { changed: false, tickMin: prevTick, snapshot: prevSnapshot };
  }

  const prevQueues = prevSnapshot?.queues || {};
  const nextQueues = {};
  const deltaTicks = prevTick == null ? 99 : Math.floor((targetTick - prevTick) / TERMINAL_QUEUE_TICK_MINUTES);

  for (const code of ALL_TERMINAL_CODES) {
    const gate = getTerminalGateStatus(code, targetTick);
    if (!gate.isOpen) {
      nextQueues[code] = 0;
      continue;
    }
    const target = computeTargetQueueMin(code, targetTick, rng);
    const prevVal = Number(prevQueues[code]);
    if (prevTick == null || deltaTicks > 4 || !Number.isFinite(prevVal) || prevVal <= 0) {
      nextQueues[code] = target;
    } else {
      // Smooth EMA + bounded step per 10-min tick (prevents unrealistic 20m -> 5m cliff drops)
      let cur = prevVal;
      for (let t = 0; t < deltaTicks; t++) {
        const stepTarget = t === deltaTicks - 1 ? target : computeTargetQueueMin(code, prevTick + (t + 1) * TERMINAL_QUEUE_TICK_MINUTES, rng);
        const ema = Math.round(cur * 0.65 + stepTarget * 0.35);
        const delta = Math.max(-MAX_QUEUE_STEP_PER_TICK_MIN, Math.min(MAX_QUEUE_STEP_PER_TICK_MIN, ema - cur));
        cur = Math.max(0, Math.min(TERMINAL_PROFILES[code].maxWait, cur + delta));
      }
      nextQueues[code] = cur;
    }
  }

  return {
    changed: true,
    tickMin: targetTick,
    snapshot: {
      last_tick_min: targetTick,
      queues: nextQueues,
    },
  };
}

export function exportTerminalQueueSnapshot(snapshot) {
  return {
    last_tick_min: Number.isFinite(Number(snapshot?.last_tick_min)) ? Math.floor(Number(snapshot.last_tick_min)) : 0,
    queues: { ...(snapshot?.queues || {}) },
  };
}

/**
 * Retrieve current queue wait (minutes) for a terminal at simTimeMin.
 * Falls back to deterministic baseline if state.terminal_queues is not yet initialized.
 */
export function getTerminalQueueWait(state, code, simTimeMin = 0) {
  const key = String(code || '').toUpperCase();
  const gate = getTerminalGateStatus(key, simTimeMin);
  if (!gate.isOpen) return 0;
  const saved = state?.terminal_queues?.queues?.[key];
  if (Number.isFinite(Number(saved)) && Number(saved) >= 0) {
    return Math.round(Number(saved));
  }
  const prof = TERMINAL_PROFILES[key];
  if (!prof) return 0;
  const diurnal = getDiurnalFactor(prof, simTimeMin);
  const dayFactor = getDayFactor(simTimeMin);
  return Math.max(0, Math.min(prof.maxWait, Math.round((prof.baseOffPeak + (prof.basePeak - prof.baseOffPeak) * diurnal) * dayFactor * prof.scale)));
}

export function buildTerminalQueuesMap(state, simTimeMin = 0) {
  const map = {};
  for (const code of ALL_TERMINAL_CODES) {
    map[code] = getTerminalQueueWait(state, code, simTimeMin);
  }
  return map;
}
