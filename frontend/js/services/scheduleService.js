/**
 * V7.3.0 TMS Reserved Windows Timeline Scheduler
 * - Enables pre-planning future-pickup dispatches (8-18h out) without locking
 *   tractors, trailers, or drivers immediately.
 * - Resources stay 'Available' until (start_min - SCHEDULE_PRE_DISPATCH_BUFFER_MIN)
 *   and may run any non-conflicting fill-in trip that finishes with turnaround buffer.
 */

export const SCHEDULE_PRE_DISPATCH_BUFFER_MIN = 15;

export function getActiveReservedWindows(entity) {
  if (!entity || !Array.isArray(entity.reserved_windows)) return [];
  return entity.reserved_windows.filter((w) => (
    w
    && typeof w.plan_code === 'string'
    && Number.isFinite(Number(w.start_min))
    && Number.isFinite(Number(w.end_min))
  ));
}

export function windowsOverlap(aStart, aEnd, bStart, bEnd, bufferMin = 0) {
  const buf = Math.max(0, Number(bufferMin) || 0);
  return (Number(aStart) - buf) < Number(bEnd) && (Number(aEnd) + buf) > Number(bStart);
}

export function hasScheduleConflict(entity, startMin, endMin, bufferMin = SCHEDULE_PRE_DISPATCH_BUFFER_MIN, ignorePlanCode = null) {
  const list = getActiveReservedWindows(entity);
  for (const w of list) {
    if (ignorePlanCode && w.plan_code === ignorePlanCode) continue;
    if (windowsOverlap(startMin, endMin, w.start_min, w.end_min, bufferMin)) {
      return w;
    }
  }
  return null;
}

export function addReservedWindow(entity, win) {
  if (!entity || !win || !win.plan_code) return;
  if (!Array.isArray(entity.reserved_windows)) {
    entity.reserved_windows = [];
  }
  entity.reserved_windows = entity.reserved_windows.filter((w) => w && w.plan_code !== win.plan_code);
  entity.reserved_windows.push({
    plan_code: win.plan_code,
    start_min: Number(win.start_min),
    end_min: Number(win.end_min),
    origin_terminal: win.origin_terminal || null,
    first_loaded_origin: win.first_loaded_origin || null,
    first_loaded_start_min: win.first_loaded_start_min != null ? Number(win.first_loaded_start_min) : null,
    destination_terminal: win.destination_terminal || null,
  });
  entity.reserved_windows.sort((a, b) => Number(a.start_min) - Number(b.start_min));
}

export function removeReservedWindow(entity, planCode) {
  if (!entity || !Array.isArray(entity.reserved_windows)) return;
  entity.reserved_windows = entity.reserved_windows.filter((w) => w && w.plan_code !== planCode);
}

export function computePlanWindow(plan, fallbackNowMin = 0) {
  const trips = Array.isArray(plan?.trips) ? plan.trips : [];
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const t of trips) {
    const s = Number(t.load_start_min ?? t.start_min ?? plan?.start_at_min ?? fallbackNowMin);
    const e = Number(t.end_min ?? t.arrive_min ?? plan?.end_at_min ?? s);
    if (Number.isFinite(s) && s < minStart) minStart = s;
    if (Number.isFinite(e) && e > maxEnd) maxEnd = e;
  }
  if (!Number.isFinite(minStart)) {
    minStart = Number(plan?.start_at_min ?? plan?.planned_at_min ?? fallbackNowMin);
  }
  if (!Number.isFinite(maxEnd)) {
    maxEnd = Number(plan?.end_at_min ?? minStart);
  }
  return { startMin: minStart, endMin: Math.max(minStart, maxEnd) };
}


export const FILL_IN_MAX_DEADHEAD_MI = 100; // Standard US deadhead radius (mi)
export const FILL_IN_BUFFER_MIN = 30;       // User-locked turnaround buffer (min)
export const FILL_IN_EST_AVG_SPEED_MPH = 45; // Real CA effective truck avg speed (grades/traffic/city)

function safeRoadMiles(routing, fromTerm, toTerm) {
  if (!fromTerm || !toTerm) return Infinity;
  if (fromTerm === toTerm) return 0;
  try {
    if (routing && typeof routing.getDistance === 'function') {
      const d = Number(routing.getDistance(fromTerm, toTerm)?.distance_miles);
      if (Number.isFinite(d) && d >= 0) return d;
    }
  } catch {
    return Infinity;
  }
  return Infinity;
}

export function getScheduledPlansForMatch(state) {
  const active = Array.isArray(state?.active_dispatches) ? state.active_dispatches : [];
  const units = Array.isArray(state?.equipment_units) ? state.equipment_units : [];
  const out = [];
  for (const plan of active) {
    if (!plan || plan.status !== 'Scheduled') continue;
    const trips = Array.isArray(plan.trips) ? plan.trips.slice() : [];
    if (trips.length === 0) continue;
    trips.sort((a, b) => Number(a.start_min ?? a.load_start_min ?? 0) - Number(b.start_min ?? b.load_start_min ?? 0));
    const firstLoaded = trips.find((t) => (t.leg_type || 'Loaded') === 'Loaded') || trips[0];
    const tractor = units.find((u) => u.id === firstLoaded.tractor_unit_id) || units.find((u) => u.id === trips[0].tractor_unit_id);
    if (!tractor || tractor.status !== 'Available') continue;
    const targetStartMin = Number(firstLoaded.load_start_min ?? firstLoaded.start_min ?? plan.start_at_min ?? 0);
    const targetTerm = firstLoaded.origin_terminal || trips[0].origin_terminal;
    if (!targetTerm) continue;
    out.push({
      plan_code: plan.plan_code,
      plan,
      tractor,
      target_terminal: targetTerm,
      target_start_min: targetStartMin,
    });
  }
  return out;
}

/**
 * V7.4.0 Evaluate whether a Load Board offer can serve as a realistic Fill-In load
 * before a tractor's upcoming Scheduled plan (fixed 100 mi deadhead radius, 30m turnaround buffer).
 */
export function evaluateFillInLoad({ load, tractor, plan, nowSimMin = 0, routing, settings, minPhysFn }) {
  if (!load || !tractor || !plan) return { ok: false, reason: 'missing_input' };
  const trips = Array.isArray(plan.trips) ? plan.trips.slice() : [];
  if (trips.length === 0) return { ok: false, reason: 'empty_plan' };
  trips.sort((a, b) => Number(a.start_min ?? a.load_start_min ?? 0) - Number(b.start_min ?? b.load_start_min ?? 0));
  const firstLoaded = trips.find((t) => (t.leg_type || 'Loaded') === 'Loaded') || trips[0];
  const targetTerm = firstLoaded.origin_terminal || trips[0].origin_terminal;
  const targetStartMin = Number(firstLoaded.load_start_min ?? firstLoaded.start_min ?? plan.start_at_min ?? 0);
  const origTerm = tractor.current_terminal;

  if (load.origin_terminal !== origTerm) return { ok: false, reason: 'wrong_origin' };

  const dhAfterMiles = safeRoadMiles(routing, load.destination_terminal, targetTerm);
  if (!Number.isFinite(dhAfterMiles) || dhAfterMiles > FILL_IN_MAX_DEADHEAD_MI + 1e-6) {
    return { ok: false, reason: 'outside_radius', dhAfterMiles };
  }

  const origToTargetMiles = safeRoadMiles(routing, origTerm, targetTerm);
  const avgSpeed = FILL_IN_EST_AVG_SPEED_MPH;
  const minPhys = typeof minPhysFn === 'function'
    ? Math.max(0, Number(minPhysFn(load, { ...(settings || {}), default_avg_speed_mph: avgSpeed })) || 0)
    : Math.round((Number(load.road_distance_miles || 0) / avgSpeed) * 60) + 60;
  const dhAfterDriveMin = dhAfterMiles > 0 ? Math.round((dhAfterMiles / avgSpeed) * 60) : 0;

  const earliestStart = Math.max(Number(nowSimMin) || 0, Number(load.earliest_pickup_min ?? nowSimMin));
  const finishWithRepoMin = earliestStart + minPhys + dhAfterDriveMin + FILL_IN_BUFFER_MIN;
  const slackMin = Math.round(targetStartMin - finishWithRepoMin);
  if (slackMin < 0) {
    return { ok: false, reason: 'insufficient_time', slackMin, dhAfterMiles };
  }

  const savedDeadheadMiles = Number.isFinite(origToTargetMiles)
    ? Math.max(0, Math.round((origToTargetMiles - dhAfterMiles) * 10) / 10)
    : 0;

  return {
    ok: true,
    target_terminal: targetTerm,
    dh_after_miles: Math.round(dhAfterMiles * 10) / 10,
    saved_deadhead_miles: savedDeadheadMiles,
    orig_to_target_miles: Number.isFinite(origToTargetMiles) ? Math.round(origToTargetMiles * 10) / 10 : null,
    finish_with_repo_min: finishWithRepoMin,
    slack_min: slackMin,
  };
}
