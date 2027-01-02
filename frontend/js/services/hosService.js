/**
 * V7.0.0 Real FMCSA Hours of Service (HOS) Engine — Property-Carrying (49 CFR § 395)
 *
 * Strictly bound to the DRIVER (person), never the truck:
 * - 11-Hour Driving Limit (660 min)
 * - 14-Hour On-Duty Window (840 min — runs continuously once shift starts)
 * - 30-Minute Break after 8 hours (480 min) of driving
 * - 10-Hour Off-Duty / Sleeper Berth Reset (600 min)
 * - 70-Hour / 8-Day Rolling Cycle Limit (4,200 min) + 34-Hour Restart (2,040 min)
 * - 150 Air-Mile Short-Haul Exemption for Local drivers (49 CFR § 395.1(e)(1)):
 *     starts & returns to home_terminal within 150 statute air-miles & 14h -> exempt from 30m break.
 */

import { formatSimClock } from './clockService.js';

export const HOS_MAX_DRIVE_MIN = 660;       // 11h
export const HOS_MAX_WINDOW_MIN = 840;      // 14h
export const HOS_BREAK_AFTER_MIN = 480;     // 8h driving
export const HOS_BREAK_DURATION_MIN = 30;   // 30m break
export const HOS_REST_RESET_MIN = 600;      // 10h off-duty / sleeper reset
export const HOS_CYCLE_LIMIT_MIN = 4200;    // 70h / 8 days
export const HOS_RESTART_MIN = 2040;        // 34h continuous restart
export const HOS_SHORT_HAUL_AIR_MILES = 150;
export const HOS_ADVERSE_EXTRA_MIN = 120;   // 49 CFR § 395.1(b)(1): +2h drive & +2h window

export function formatHosMinutes(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `${h}h ${String(r).padStart(2, '0')}m`;
}

export function haversineAirMiles(lat1, lng1, lat2, lng2) {
  const R = 3958.7613; // Earth radius in statute miles
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getCycleUsedMin(driver) {
  const days = Array.isArray(driver?.hos_cycle_days) ? driver.hos_cycle_days : [];
  let sum = 0;
  for (let i = 0; i < Math.min(8, days.length); i++) {
    sum += Math.max(0, Number(days[i]) || 0);
  }
  return sum;
}

/**
 * 8-Day Rolling Cycle Recap (49 CFR § 395.3(b)):
 * Shift hos_cycle_days right whenever calendar days advance past midnight.
 * Mutates driver in place and returns number of days rolled.
 */
export function rollDriverCycleDays(driver, simTimeMin = 0) {
  if (!driver) return 0;
  const curDay = Math.max(0, Math.floor((Number(simTimeMin) || 0) / 1440));
  if (!Array.isArray(driver.hos_cycle_days) || driver.hos_cycle_days.length !== 8) {
    driver.hos_cycle_days = [0, 0, 0, 0, 0, 0, 0, 0];
  }
  if (!Number.isFinite(Number(driver.hos_last_cycle_day))) {
    driver.hos_last_cycle_day = curDay;
    return 0;
  }
  const deltaDays = curDay - Math.floor(Number(driver.hos_last_cycle_day));
  if (deltaDays <= 0) return 0;
  const next = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) {
    const srcIdx = i - deltaDays;
    next[i] = srcIdx >= 0 ? Math.max(0, Number(driver.hos_cycle_days[srcIdx]) || 0) : 0;
  }
  driver.hos_cycle_days = next;
  driver.hos_last_cycle_day = curDay;
  return deltaDays;
}

/**
 * Detect whether a route has active severe weather or major incidents qualifying
 * for the FMCSA Adverse Driving Conditions exception (49 CFR § 395.1(b)(1)).
 */
export function routeHasAdverseConditions(routePath, roadGraph = null) {
  if (!routePath || !Array.isArray(routePath.edges) || routePath.edges.length === 0) return false;
  for (const e of routePath.edges) {
    const live = (roadGraph?.edges?.get?.(e.id)) || e;
    const wxMult = Number(live?.weather_speed_mult ?? 1.0);
    const incMult = Number(live?.incident_speed_mult ?? 1.0);
    if (live?.weather_closed || live?.incident_closed) return true;
    if (Number.isFinite(wxMult) && wxMult > 0 && wxMult <= 0.78) return true;
    if (Number.isFinite(incMult) && incMult > 0 && incMult <= 0.7) return true;
  }
  return false;
}

export function isShortHaulEligible(driver, originCode, stopCodes = [], terminals = []) {
  if (!driver || driver.type !== 'Local') return false;
  const homeCode = driver.home_terminal;
  if (!homeCode || originCode !== homeCode) return false;
  const list = Array.isArray(stopCodes) ? stopCodes.filter(Boolean) : [];
  if (list.length > 0 && list[list.length - 1] !== homeCode) return false;

  const tmByCode = new Map((terminals || []).map((t) => [t.code, t]));
  const homeTm = tmByCode.get(homeCode);
  if (!homeTm || !Number.isFinite(Number(homeTm.lat)) || !Number.isFinite(Number(homeTm.lng))) {
    return false;
  }
  for (const code of list) {
    const tm = tmByCode.get(code);
    if (!tm || !Number.isFinite(Number(tm.lat)) || !Number.isFinite(Number(tm.lng))) return false;
    const dist = haversineAirMiles(Number(homeTm.lat), Number(homeTm.lng), Number(tm.lat), Number(tm.lng));
    if (dist > HOS_SHORT_HAUL_AIR_MILES) return false;
  }
  return true;
}

export function getDriverHosSnapshot(driver, simTimeMin = 0) {
  const now = Math.max(0, Number(simTimeMin) || 0);
  const driveUsed = Math.max(0, Number(driver?.hos_drive_used_min) || 0);
  const windowUsed = Math.max(0, Number(driver?.hos_window_used_min) || 0);
  const sinceBreak = Math.max(0, Number(driver?.hos_since_break_min) || 0);
  // Read-only 8-day rolling cycle projection if caller hasn't rolled yet
  let cycleDays = Array.isArray(driver?.hos_cycle_days) && driver.hos_cycle_days.length === 8
    ? driver.hos_cycle_days
    : [0, 0, 0, 0, 0, 0, 0, 0];
  if (Number.isFinite(Number(driver?.hos_last_cycle_day))) {
    const deltaDays = Math.max(0, Math.floor(now / 1440) - Math.floor(Number(driver.hos_last_cycle_day)));
    if (deltaDays > 0) {
      cycleDays = Array.from({ length: 8 }, (_, i) => (i - deltaDays >= 0 ? Math.max(0, Number(cycleDays[i - deltaDays]) || 0) : 0));
    }
  }
  const cycleUsed = cycleDays.reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
  const restUntil = Number(driver?.hos_rest_until_min) || 0;
  const isResting = restUntil > now;

  return {
    driveUsedMin: driveUsed,
    driveRemMin: Math.max(0, HOS_MAX_DRIVE_MIN - driveUsed),
    windowUsedMin: windowUsed,
    windowRemMin: Math.max(0, HOS_MAX_WINDOW_MIN - windowUsed),
    sinceBreakMin: sinceBreak,
    breakRemMin: Math.max(0, HOS_BREAK_AFTER_MIN - sinceBreak),
    cycleUsedMin: cycleUsed,
    cycleRemMin: Math.max(0, HOS_CYCLE_LIMIT_MIN - cycleUsed),
    isResting,
    restUntilMin: isResting ? restUntil : 0,
    restReason: isResting ? (driver?.hos_rest_reason || '10h Off-Duty') : null,
    restLocation: isResting ? (driver?.hos_rest_location || null) : null,
  };
}

/**
 * Find the nearest legal rest location (rest area / truck stop from ca_rest_areas.json, or terminal).
 * Formats location text to mirror Active Dispatches live highway format:
 *   e.g. "I-5 NB · Tejon Pass / Lebec Rest Area" or "Terminal LA · Los Angeles Hub"
 */
export function findNearestLegalRestStop(roadGraph, terminals = [], lat = null, lng = null, terminalCode = null) {
  if (terminalCode) {
    const tm = (terminals || []).find((t) => t.code === terminalCode);
    if (tm) {
      return {
        kind: 'terminal',
        id: tm.code,
        highway: null,
        name: tm.name || tm.code,
        text: `Terminal ${tm.code} · ${tm.name || tm.code}`
      };
    }
  }
  const restAreas = Array.isArray(roadGraph?.restAreas)
    ? roadGraph.restAreas
    : (roadGraph?.restAreas instanceof Map ? [...roadGraph.restAreas.values()] : []);

  if (restAreas.length > 0 && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    let best = null;
    let bestD2 = Infinity;
    for (const ra of restAreas) {
      const rLat = Number(ra.lat);
      const rLng = Number(ra.lng);
      if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
      const d2 = (rLat - Number(lat)) ** 2 + (rLng - Number(lng)) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = ra;
      }
    }
    if (best) {
      const hw = best.highway || 'Hwy';
      const dir = best.direction ? ` ${best.direction}` : '';
      return {
        kind: 'rest_area',
        id: best.id,
        highway: hw,
        name: best.name,
        text: `${hw}${dir} · ${best.name}`
      };
    }
  }

  // Fallback: nearest terminal
  if (Array.isArray(terminals) && terminals.length > 0 && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    let bestTm = terminals[0];
    let bestD2 = Infinity;
    for (const tm of terminals) {
      const d2 = (Number(tm.lat) - Number(lat)) ** 2 + (Number(tm.lng) - Number(lng)) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestTm = tm;
      }
    }
    return {
      kind: 'terminal',
      id: bestTm.code,
      highway: null,
      name: bestTm.name || bestTm.code,
      text: `Terminal ${bestTm.code} · ${bestTm.name || bestTm.code}`
    };
  }

  return {
    kind: 'terminal',
    id: 'LA',
    highway: null,
    name: 'Terminal',
    text: 'Terminal LA'
  };
}

/**
 * Compute required HOS rest stops for a planned leg (never driving past legal limits).
 * Returns { extraRestMin, rests: [{ reason, durationMin, atRatio, locationText }] }.
 */
export function planHosRestStopsForLeg(driver, driveMin, onDutyMin = 0, opts = {}) {
  const dMin = Math.max(0, Math.round(Number(driveMin) || 0));
  const odMin = Math.max(0, Math.round(Number(onDutyMin) || 0));
  if (!driver || dMin <= 0) return { extraRestMin: 0, rests: [] };

  const isShortHaul = Boolean(opts.isShortHaulExempt);
  const adverseBonus = opts.adverseDriving ? HOS_ADVERSE_EXTRA_MIN : 0;
  const maxDriveLimit = HOS_MAX_DRIVE_MIN + adverseBonus;
  const maxWindowLimit = HOS_MAX_WINDOW_MIN + adverseBonus;
  const snap = getDriverHosSnapshot(driver, opts.simTimeMin || 0);
  const rests = [];
  let extraRestMin = 0;

  let remDrive = dMin;
  let availDrive = Math.max(0, maxDriveLimit - snap.driveUsedMin);
  let availWindow = Math.max(0, maxWindowLimit - snap.windowUsedMin);
  let availBreak = isShortHaul ? Infinity : snap.breakRemMin;
  let availCycle = snap.cycleRemMin;
  let elapsedDrive = 0;

  const pickLoc = (ratio, rem = Infinity) => {
    if (opts.toTerminal && (ratio >= 0.92 || rem <= 20)) {
      return `Terminal ${opts.toTerminal}`;
    }
    if (opts.routePath && opts.roadGraph && typeof opts.roadGraph.getPositionAlongPath === 'function') {
      const pPos = opts.roadGraph.getPositionAlongPath(opts.routePath, opts.routePath.distance_miles * ratio);
      if (pPos && Number.isFinite(pPos.lat) && Number.isFinite(pPos.lng)) {
        return findNearestLegalRestStop(opts.roadGraph, opts.terminals, pPos.lat, pPos.lng, null).text;
      }
    }
    if (opts.roadGraph && Array.isArray(opts.terminals)) {
      const fromTm = opts.terminals.find((t) => t.code === opts.fromTerminal);
      const toTm = opts.terminals.find((t) => t.code === opts.toTerminal);
      if (fromTm && toTm) {
        const lat = Number(fromTm.lat) + (Number(toTm.lat) - Number(fromTm.lat)) * ratio;
        const lng = Number(fromTm.lng) + (Number(toTm.lng) - Number(fromTm.lng)) * ratio;
        return findNearestLegalRestStop(opts.roadGraph, opts.terminals, lat, lng, null).text;
      }
    }
    return opts.toTerminal ? `Terminal ${opts.toTerminal}` : 'Legal Rest Area';
  };

  // Initial on-duty work (e.g. Pre-Trip / loading / gate wait) consumes 14h window & 70h cycle.
  // Per 49 CFR § 395.3(a)(3)(ii), ANY consecutive >= 30m non-driving qualifies as the 30m break.
  availWindow = Math.max(0, availWindow - odMin);
  availCycle = Math.max(0, availCycle - odMin);
  if (!isShortHaul && odMin >= HOS_BREAK_DURATION_MIN) {
    availBreak = HOS_BREAK_AFTER_MIN;
  }

  let guard = 0;
  while (remDrive > 0 && guard++ < 12) {
    if (availCycle <= 0) {
      extraRestMin += HOS_RESTART_MIN;
      rests.push({ reason: '34h Restart', durationMin: HOS_RESTART_MIN, atRatio: elapsedDrive / dMin, locationText: pickLoc(elapsedDrive / dMin, remDrive) });
      availCycle = HOS_CYCLE_LIMIT_MIN;
      availDrive = HOS_MAX_DRIVE_MIN;
      availWindow = HOS_MAX_WINDOW_MIN;
      availBreak = isShortHaul ? Infinity : HOS_BREAK_AFTER_MIN;
      continue;
    }
    if (availDrive <= 0 || availWindow <= 0) {
      extraRestMin += HOS_REST_RESET_MIN;
      rests.push({ reason: '10h Off-Duty', durationMin: HOS_REST_RESET_MIN, atRatio: elapsedDrive / dMin, locationText: pickLoc(elapsedDrive / dMin, remDrive) });
      availDrive = HOS_MAX_DRIVE_MIN;
      availWindow = HOS_MAX_WINDOW_MIN;
      availBreak = isShortHaul ? Infinity : HOS_BREAK_AFTER_MIN;
      continue;
    }
    if (!isShortHaul && availBreak <= 0) {
      extraRestMin += HOS_BREAK_DURATION_MIN;
      rests.push({ reason: '30m Break', durationMin: HOS_BREAK_DURATION_MIN, atRatio: elapsedDrive / dMin, locationText: pickLoc(elapsedDrive / dMin, remDrive) });
      availWindow = Math.max(0, availWindow - HOS_BREAK_DURATION_MIN);
      availBreak = HOS_BREAK_AFTER_MIN;
      continue;
    }

    const chunk = Math.min(remDrive, availDrive, availWindow, availBreak, availCycle);
    remDrive -= chunk;
    elapsedDrive += chunk;
    availDrive -= chunk;
    availWindow -= chunk;
    availCycle -= chunk;
    if (!isShortHaul) availBreak -= chunk;
  }

  return { extraRestMin, rests };
}

/**
 * Format the Active Dispatches Live Phase sub-lines when a unit is resting.
 */
export function formatRestingLiveLines(restInfo) {
  if (!restInfo) return { badge: 'Resting', line1: '', line2: '' };
  const reason = restInfo.reason || '10h Off-Duty';
  const loc = restInfo.locationText || '';
  const until = Number.isFinite(Number(restInfo.untilMin)) && Number(restInfo.untilMin) > 0
    ? `Until ${formatSimClock(Number(restInfo.untilMin), false)}`
    : '';
  return {
    badge: `Resting (${reason})`,
    line1: loc,
    line2: until
  };
}

/**
 * Convert planned leg rest stops (relative ratios) into absolute timeline blocks,
 * and compute the driver's resulting HOS clock state at the end of the leg.
 *
 * Returns:
 *   { extraRestMin, restStops: [{ reason, duration_min, start_min, end_min, location_text, at_ratio }], endHos }
 */
export function buildAbsoluteRestStopsForLeg(driver, driveMin, onDutyBeforeDriveMin, legStartMin, opts = {}) {
  const dMin = Math.max(0, Math.round(Number(driveMin) || 0));
  const odBefore = Math.max(0, Math.round(Number(onDutyBeforeDriveMin) || 0));
  const odAfter = Math.max(0, Math.round(Number(opts.onDutyAfterDriveMin) || 0));
  const baseStart = Number(legStartMin) || 0;
  const isShortHaul = Boolean(opts.isShortHaulExempt);
  const adverseBonus = opts.adverseDriving ? HOS_ADVERSE_EXTRA_MIN : 0;
  const maxDriveLimit = HOS_MAX_DRIVE_MIN + adverseBonus;
  const maxWindowLimit = HOS_MAX_WINDOW_MIN + adverseBonus;

  const snap = getDriverHosSnapshot(driver, opts.simTimeMin ?? baseStart);
  let availDrive = Math.max(0, maxDriveLimit - snap.driveUsedMin);
  let availWindow = Math.max(0, maxWindowLimit - snap.windowUsedMin - odBefore);
  let availBreak = isShortHaul ? Infinity : (odBefore >= HOS_BREAK_DURATION_MIN ? HOS_BREAK_AFTER_MIN : snap.breakRemMin);
  let availCycle = Math.max(0, snap.cycleRemMin - odBefore);

  let driveUsed = snap.driveUsedMin;
  let windowUsed = snap.windowUsedMin + odBefore;
  let sinceBreak = (!isShortHaul && odBefore >= HOS_BREAK_DURATION_MIN) ? 0 : snap.sinceBreakMin;
  const curDay = Math.max(0, Math.floor((Number(opts.simTimeMin ?? baseStart) || 0) / 1440));
  let cycleDays = Array.isArray(driver?.hos_cycle_days) && driver.hos_cycle_days.length === 8
    ? driver.hos_cycle_days.map((v) => Math.max(0, Number(v) || 0))
    : [0, 0, 0, 0, 0, 0, 0, 0];
  if (Number.isFinite(Number(driver?.hos_last_cycle_day))) {
    const deltaDays = Math.max(0, curDay - Math.floor(Number(driver.hos_last_cycle_day)));
    if (deltaDays > 0) {
      cycleDays = Array.from({ length: 8 }, (_, i) => (i - deltaDays >= 0 ? cycleDays[i - deltaDays] : 0));
    }
  }
  cycleDays[0] += odBefore;

  const pickLoc = (ratio, rem = Infinity) => {
    if (opts.toTerminal && (ratio >= 0.92 || rem <= 20)) {
      return `Terminal ${opts.toTerminal}`;
    }
    if (opts.routePath && opts.roadGraph && typeof opts.roadGraph.getPositionAlongPath === 'function') {
      const pPos = opts.roadGraph.getPositionAlongPath(opts.routePath, opts.routePath.distance_miles * ratio);
      if (pPos && Number.isFinite(pPos.lat) && Number.isFinite(pPos.lng)) {
        return findNearestLegalRestStop(opts.roadGraph, opts.terminals, pPos.lat, pPos.lng, null).text;
      }
    }
    if (opts.roadGraph && Array.isArray(opts.terminals)) {
      const fromTm = opts.terminals.find((t) => t.code === opts.fromTerminal);
      const toTm = opts.terminals.find((t) => t.code === opts.toTerminal);
      if (fromTm && toTm) {
        const lat = Number(fromTm.lat) + (Number(toTm.lat) - Number(fromTm.lat)) * ratio;
        const lng = Number(fromTm.lng) + (Number(toTm.lng) - Number(fromTm.lng)) * ratio;
        return findNearestLegalRestStop(opts.roadGraph, opts.terminals, lat, lng, null).text;
      }
    }
    return opts.toTerminal ? `Terminal ${opts.toTerminal}` : 'Legal Rest Area';
  };

  let remDrive = dMin;
  let elapsedDrive = 0;
  let cursorMin = baseStart;
  let extraRestMin = 0;
  const restStops = [];
  let guard = 0;

  while (remDrive > 0 && guard++ < 12) {
    const ratio = dMin > 0 ? Math.min(1, Math.max(0, elapsedDrive / dMin)) : 0;
    if (availCycle <= 0) {
      const dur = HOS_RESTART_MIN;
      restStops.push({ reason: '34h Restart', duration_min: dur, start_min: cursorMin, end_min: cursorMin + dur, location_text: pickLoc(ratio, remDrive), at_ratio: ratio });
      cursorMin += dur;
      extraRestMin += dur;
      for (let i = 0; i < 8; i++) cycleDays[i] = 0;
      driveUsed = 0; windowUsed = 0; sinceBreak = 0;
      availCycle = HOS_CYCLE_LIMIT_MIN;
      availDrive = HOS_MAX_DRIVE_MIN;
      availWindow = HOS_MAX_WINDOW_MIN;
      availBreak = isShortHaul ? Infinity : HOS_BREAK_AFTER_MIN;
      continue;
    }
    if (availDrive <= 0 || availWindow <= 0) {
      const dur = HOS_REST_RESET_MIN;
      restStops.push({ reason: '10h Off-Duty', duration_min: dur, start_min: cursorMin, end_min: cursorMin + dur, location_text: pickLoc(ratio, remDrive), at_ratio: ratio });
      cursorMin += dur;
      extraRestMin += dur;
      driveUsed = 0; windowUsed = 0; sinceBreak = 0;
      availDrive = HOS_MAX_DRIVE_MIN;
      availWindow = HOS_MAX_WINDOW_MIN;
      availBreak = isShortHaul ? Infinity : HOS_BREAK_AFTER_MIN;
      continue;
    }
    if (!isShortHaul && availBreak <= 0) {
      const dur = HOS_BREAK_DURATION_MIN;
      restStops.push({ reason: '30m Break', duration_min: dur, start_min: cursorMin, end_min: cursorMin + dur, location_text: pickLoc(ratio, remDrive), at_ratio: ratio });
      cursorMin += dur;
      extraRestMin += dur;
      windowUsed += dur;
      sinceBreak = 0;
      availWindow = Math.max(0, availWindow - dur);
      availBreak = HOS_BREAK_AFTER_MIN;
      continue;
    }

    const chunk = Math.min(remDrive, availDrive, availWindow, availBreak, availCycle);
    remDrive -= chunk;
    elapsedDrive += chunk;
    cursorMin += chunk;
    driveUsed += chunk;
    windowUsed += chunk;
    cycleDays[0] += chunk;
    availDrive -= chunk;
    availWindow -= chunk;
    availCycle -= chunk;
    if (!isShortHaul) {
      sinceBreak += chunk;
      availBreak -= chunk;
    }
  }

  // Apply post-drive on-duty work (unloading, destination gate queue, post-trip inspection)
  // Per 49 CFR § 395.3(a)(3)(ii), >= 30m consecutive non-driving resets the 30m break clock.
  if (odAfter > 0) {
    windowUsed += odAfter;
    cycleDays[0] += odAfter;
    if (!isShortHaul && odAfter >= HOS_BREAK_DURATION_MIN) {
      sinceBreak = 0;
    }
  }

  return {
    extraRestMin,
    restStops,
    adverseDrivingUsed: Boolean(opts.adverseDriving && driveUsed > HOS_MAX_DRIVE_MIN),
    endHos: {
      hos_drive_used_min: Math.round(driveUsed),
      hos_window_used_min: Math.round(windowUsed),
      hos_since_break_min: Math.round(sinceBreak),
      hos_cycle_days: cycleDays.map((v) => Math.round(v)),
      hos_last_cycle_day: curDay,
    }
  };
}

/**
 * Compute real-time HOS snapshot for a driver at `simTimeMin`, accounting for active
 * in-transit driving progress and scheduled legal rest stops (`trip.hos_rest_stops`).
 */
export function getLiveDriverHosAt(driver, activeDispatches = [], simTimeMin = 0) {
  const now = Math.max(0, Number(simTimeMin) || 0);
  const base = getDriverHosSnapshot(driver, now);
  if (!driver || !Array.isArray(activeDispatches) || activeDispatches.length === 0) {
    return { ...base, liveStatus: base.isResting ? 'Resting' : (driver?.status || 'Available'), activeRestRemainingMin: base.isResting ? Math.max(0, base.restUntilMin - now) : 0 };
  }

  // Collect all trips assigned to this driver across active dispatches
  const myTrips = [];
  for (const plan of activeDispatches) {
    for (const t of plan?.trips || []) {
      if (t?.driver_id != null && Number(t.driver_id) === Number(driver.id)) {
        myTrips.push(t);
      }
    }
  }
  if (myTrips.length === 0) {
    return { ...base, liveStatus: base.isResting ? 'Resting' : (driver.status || 'Available'), activeRestRemainingMin: base.isResting ? Math.max(0, base.restUntilMin - now) : 0 };
  }

  myTrips.sort((a, b) => (Number(a.start_min) || 0) - (Number(b.start_min) || 0));

  let driveUsed = base.driveUsedMin;
  let windowUsed = base.windowUsedMin;
  let sinceBreak = base.sinceBreakMin;
  let cycleUsed = base.cycleUsedMin;
  let activeRest = null;
  let isCurrentlyDriving = false;

  for (const trip of myTrips) {
    const dep = Number(trip.start_min ?? 0);
    const arr = Number(trip.arrive_min ?? trip.end_min ?? dep);
    if (now < dep) break;

    const rests = Array.isArray(trip.hos_rest_stops)
      ? [...trip.hos_rest_stops].sort((a, b) => Number(a.start_min) - Number(b.start_min))
      : [];

    let cursor = dep;
    for (const rs of rests) {
      const rsStart = Number(rs.start_min ?? cursor);
      const rsEnd = Number(rs.end_min ?? (rsStart + Number(rs.duration_min || 0)));
      // Driving chunk before this rest stop
      const chunkEnd = Math.min(now, rsStart);
      if (chunkEnd > cursor) {
        const dt = chunkEnd - cursor;
        driveUsed += dt;
        windowUsed += dt;
        sinceBreak += dt;
        cycleUsed += dt;
      }
      if (now < rsStart) {
        cursor = chunkEnd;
        isCurrentlyDriving = true;
        break;
      }
      if (now >= rsStart && now < rsEnd) {
        activeRest = {
          reason: rs.reason || '10h Off-Duty',
          locationText: rs.location_text || '',
          untilMin: rsEnd,
          remainingMin: Math.max(0, rsEnd - now),
        };
        cursor = rsEnd;
        break;
      }
      if (now >= rsEnd) {
        if (rs.reason === '34h Restart') {
          driveUsed = 0; windowUsed = 0; sinceBreak = 0; cycleUsed = 0;
        } else if (rs.reason === '10h Off-Duty') {
          driveUsed = 0; windowUsed = 0; sinceBreak = 0;
        } else if (rs.reason === '30m Break') {
          sinceBreak = 0;
          windowUsed += Math.max(0, rsEnd - rsStart);
        }
        cursor = rsEnd;
      }
    }
    if (activeRest || isCurrentlyDriving) break;

    // Final driving chunk after last rest stop (up to arr or now)
    const finalEnd = Math.min(now, arr);
    if (finalEnd > cursor) {
      const dt = finalEnd - cursor;
      driveUsed += dt;
      windowUsed += dt;
      sinceBreak += dt;
      cycleUsed += dt;
      if (now < arr) isCurrentlyDriving = true;
    }
  }

  if (activeRest) {
    return {
      driveUsedMin: Math.round(driveUsed),
      driveRemMin: Math.max(0, HOS_MAX_DRIVE_MIN - Math.round(driveUsed)),
      windowUsedMin: Math.round(windowUsed),
      windowRemMin: Math.max(0, HOS_MAX_WINDOW_MIN - Math.round(windowUsed)),
      sinceBreakMin: Math.round(sinceBreak),
      breakRemMin: Math.max(0, HOS_BREAK_AFTER_MIN - Math.round(sinceBreak)),
      cycleUsedMin: Math.round(cycleUsed),
      cycleRemMin: Math.max(0, HOS_CYCLE_LIMIT_MIN - Math.round(cycleUsed)),
      isResting: true,
      restUntilMin: activeRest.untilMin,
      restReason: activeRest.reason,
      restLocation: activeRest.locationText,
      activeRestRemainingMin: activeRest.remainingMin,
      liveStatus: 'Resting',
    };
  }

  return {
    driveUsedMin: Math.round(driveUsed),
    driveRemMin: Math.max(0, HOS_MAX_DRIVE_MIN - Math.round(driveUsed)),
    windowUsedMin: Math.round(windowUsed),
    windowRemMin: Math.max(0, HOS_MAX_WINDOW_MIN - Math.round(windowUsed)),
    sinceBreakMin: Math.round(sinceBreak),
    breakRemMin: Math.max(0, HOS_BREAK_AFTER_MIN - Math.round(sinceBreak)),
    cycleUsedMin: Math.round(cycleUsed),
    cycleRemMin: Math.max(0, HOS_CYCLE_LIMIT_MIN - Math.round(cycleUsed)),
    isResting: false,
    restUntilMin: 0,
    restReason: null,
    restLocation: null,
    activeRestRemainingMin: 0,
    liveStatus: isCurrentlyDriving ? 'Driving' : (driver.status || 'Available'),
  };
}
