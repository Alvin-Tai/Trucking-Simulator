/**
 * Global Simulation Clock & Live Activity Derivation (V4.1.0)
 * Pure, deterministic helpers operating on absolute simulation minutes.
 * Displays cycling weekdays (Mon–Sun) so long playthroughs never show awkward Day 999.
 */

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // fixed 365-day year (no leap year)

export function calendarFromAbsDay(absDay) {
  const d = Math.max(0, Math.floor(Number(absDay) || 0));
  let doy = d % 365;
  let monthIdx = 0;
  while (monthIdx < 11 && doy >= MONTH_DAYS[monthIdx]) {
    doy -= MONTH_DAYS[monthIdx];
    monthIdx++;
  }
  return {
    absDay: d,
    yearIdx: Math.floor(d / 365),
    monthIdx,
    monthName: MONTH_NAMES[monthIdx],
    dayOfMonth: doy + 1,
    weekday: WEEKDAYS[d % 7]
  };
}

/**
 * Returns minutes to advance from simTimeMin to the same day of next month
 * (clamped to the last day of next month; e.g. Jan 31 -> Feb 28, Mar 31 -> Apr 30).
 */
export function computeNextMonthDeltaMinutes(simTimeMin) {
  const rawMin = Math.max(0, Number(simTimeMin) || 0);
  const absDay = Math.floor(rawMin / 1440);
  const remMin = rawMin - absDay * 1440;
  const cal = calendarFromAbsDay(absDay);
  const nextMonthIdx = (cal.monthIdx + 1) % 12;
  const targetYearIdx = cal.yearIdx + (cal.monthIdx === 11 ? 1 : 0);
  const targetDayOfMonth = Math.min(cal.dayOfMonth, MONTH_DAYS[nextMonthIdx]);
  let targetDoy = targetDayOfMonth - 1;
  for (let m = 0; m < nextMonthIdx; m++) targetDoy += MONTH_DAYS[m];
  const targetAbsDay = targetYearIdx * 365 + targetDoy;
  const targetMin = targetAbsDay * 1440 + remMin;
  return Math.max(0, targetMin - rawMin);
}

export function computeAnchoredSimTime(clock, nowTs = Date.now()) {
  if (!clock || typeof clock !== 'object') return 0;
  const anchorSim = Math.max(0, Number(clock.anchor_sim_min ?? clock.sim_time_min ?? 0) || 0);
  if (clock.is_paused) return anchorSim;
  const anchorTs = Number(clock.anchor_real_ts ?? clock.last_real_ts ?? nowTs);
  if (!Number.isFinite(anchorTs)) return anchorSim;
  const elapsedMs = Math.max(0, Number(nowTs) - anchorTs);
  const scale = Number(clock.time_scale) > 0 ? Number(clock.time_scale) : 1;
  return anchorSim + (elapsedMs / 60000.0) * scale;
}

export function formatSimClock(simTimeMin, includeSeconds = false) {
  const rawMin = Math.max(0, Number(simTimeMin) || 0);
  if (!includeSeconds) {
    const total = Math.floor(rawMin);
    const cal = calendarFromAbsDay(Math.floor(total / 1440));
    const rem = total % 1440;
    const hh = String(Math.floor(rem / 60)).padStart(2, '0');
    const mm = String(rem % 60).padStart(2, '0');
    return `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth} · ${hh}:${mm}`;
  }
  const totalSec = Math.floor(rawMin * 60 + 1e-9);
  const cal = calendarFromAbsDay(Math.floor(totalSec / 86400));
  const remSec = totalSec % 86400;
  const hh = String(Math.floor(remSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((remSec % 3600) / 60)).padStart(2, '0');
  const ss = String(remSec % 60).padStart(2, '0');
  return `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth} · ${hh}:${mm}:${ss}`;
}

export function formatDurationShort(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
}

/**
 * Returns day options starting at the current simulation day (Today .. +7d)
 * so weekday + whole-hour selects have zero ambiguity with Mon-Sun wraparound.
 */
export function buildSimDayOptions(simTimeMin, count = 8) {
  const baseDayIdx = Math.floor(Math.max(0, Number(simTimeMin) || 0) / 1440);
  const opts = [];
  for (let offset = 0; offset < count; offset++) {
    const absDay = baseDayIdx + offset;
    const cal = calendarFromAbsDay(absDay);
    const tag = offset === 0 ? ' (Today)' : ` (+${offset}d)`;
    opts.push({ absDay, offset, weekday: cal.weekday, label: `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth}${tag}` });
  }
  return opts;
}

export function simAbsMinFromDayHour(absDay, hour) {
  const d = Math.max(0, Math.floor(Number(absDay) || 0));
  const h = Math.min(23, Math.max(0, Math.floor(Number(hour) || 0)));
  return d * 1440 + h * 60;
}

export function dayHourFromSimMin(simTimeMin) {
  const total = Math.max(0, Math.floor(Number(simTimeMin) || 0));
  return {
    absDay: Math.floor(total / 1440),
    hour: Math.floor((total % 1440) / 60)
  };
}

/**
 * A dispatch plan can only be cancelled cleanly before any tractor begins
 * driving or any trailer begins loading (strictly Pre-Trip Check / Waiting).
 */
export function canCancelActiveDispatch(plan, simTimeMin) {
  if (!plan || plan.status !== 'In Progress') return false;
  const trips = plan.trips || [];
  if (trips.length === 0) return false;
  const eps = 1e-6;
  for (const trip of trips) {
    const isLoaded = (trip.leg_type === 'Loaded') || !trip.is_empty_reposition;
    if (typeof trip.start_min === 'number' && simTimeMin >= trip.start_min - eps) return false;
    if (isLoaded && typeof trip.load_start_min === 'number' && simTimeMin >= trip.load_start_min - eps) return false;
  }
  return true;
}

/**
 * Re-anchors a previewed dispatch/reposition plan's relative timestamps
 * to the current absolute simTimeMin so no leg ever starts in the past.
 */
export function anchorPlanToSimTime(plan, simTimeMin) {
  const startAt = Math.max(0, Number(simTimeMin) || 0);
  const anchored = structuredClone(plan);
  let maxEnd = startAt;

  const shiftVal = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round((v + startAt) * 100) / 100 : v);

  for (const trip of anchored.trips || []) {
    if (trip.pre_trip_start_min != null) trip.pre_trip_start_min = shiftVal(trip.pre_trip_start_min);
    if (trip.pre_trip_end_min != null) trip.pre_trip_end_min = shiftVal(trip.pre_trip_end_min);
    if (trip.post_trip_start_min != null) trip.post_trip_start_min = shiftVal(trip.post_trip_start_min);
    if (trip.post_trip_end_min != null) trip.post_trip_end_min = shiftVal(trip.post_trip_end_min);
    if (trip.post_trip_end_min != null && trip.post_trip_end_min > maxEnd) maxEnd = trip.post_trip_end_min;
    const tLoadStart = trip.load_start_min != null ? trip.load_start_min : (trip.start_min || 0);
    trip.load_start_min = shiftVal(tLoadStart);
    trip.start_min = shiftVal(trip.start_min || 0);
    trip.arrive_min = shiftVal(trip.arrive_min != null ? trip.arrive_min : (trip.start_min || 0) + (trip.drive_min || 0));
    trip.end_min = shiftVal(trip.end_min != null ? trip.end_min : (trip.arrive_min || 0) + (trip.unload_min || 0));
    if (trip.end_min > maxEnd) maxEnd = trip.end_min;
  }

  for (const ts of anchored.tractor_schedules || []) {
    ts.end_min = shiftVal(ts.end_min || 0);
    for (const leg of ts.legs || []) {
      if (leg.pre_trip_start_min != null) leg.pre_trip_start_min = shiftVal(leg.pre_trip_start_min);
      if (leg.pre_trip_end_min != null) leg.pre_trip_end_min = shiftVal(leg.pre_trip_end_min);
      if (leg.post_trip_start_min != null) leg.post_trip_start_min = shiftVal(leg.post_trip_start_min);
      if (leg.post_trip_end_min != null) leg.post_trip_end_min = shiftVal(leg.post_trip_end_min);
      const lStart = leg.load_start_min != null ? leg.load_start_min : (leg.start_min || 0);
      leg.load_start_min = shiftVal(lStart);
      leg.start_min = shiftVal(leg.start_min || 0);
      leg.arrive_min = shiftVal(leg.arrive_min != null ? leg.arrive_min : (leg.start_min || 0) + (leg.drive_min || 0));
      leg.end_min = shiftVal(leg.end_min != null ? leg.end_min : (leg.arrive_min || 0) + (leg.unload_min || 0));
    }
  }

  for (const os of anchored.order_schedules || []) {
    os.deadline_min = shiftVal(os.deadline_min || 0);
    os.delivery_min = shiftVal(os.delivery_min || 0);
    for (const leg of os.legs || []) {
      const lStart = leg.load_start_min != null ? leg.load_start_min : (leg.start_min || 0);
      leg.load_start_min = shiftVal(lStart);
      leg.start_min = shiftVal(leg.start_min || 0);
      leg.arrive_min = shiftVal(leg.arrive_min != null ? leg.arrive_min : (leg.start_min || 0) + (leg.drive_min || 0));
      leg.end_min = shiftVal(leg.end_min != null ? leg.end_min : (leg.arrive_min || 0) + (leg.unload_min || 0));
    }
  }

  anchored.started_at_min = startAt;
  anchored.end_at_min = maxEnd;
  anchored.makespan_min = Math.max(0, Math.round(maxEnd - startAt));
  return anchored;
}

/**
 * Computes the next upcoming event timestamp (> simTimeMin) across all active dispatches.
 */
export function findNextEventMin(activeDispatches, simTimeMin, equipmentUnits = []) {
  let next = null;
  const eps = 1e-4;
  for (const plan of activeDispatches || []) {
    for (const trip of plan.trips || []) {
      for (const t of [trip.pre_trip_start_min, trip.pre_trip_end_min, trip.load_start_min, trip.start_min, trip.arrive_min, trip.end_min, trip.post_trip_start_min, trip.post_trip_end_min]) {
        if (typeof t === 'number' && t > simTimeMin + eps) {
          if (next == null || t < next) next = t;
        }
      }
    }
  }
  for (const u of equipmentUnits || []) {
    for (const t of [u?.active_wash?.end_at_min, u?.active_maintenance?.end_at_min]) {
      if (typeof t === 'number' && t > simTimeMin + eps) {
        if (next == null || t < next) next = t;
      }
    }
  }
  return next;
}

/**
 * Derives a tractor's live phase inside a specific active dispatch plan.
 */
export function getTractorLiveState(plan, tractorId, simTimeMin) {
  const legs = (plan.trips || [])
    .filter((t) => t.tractor_unit_id === tractorId)
    .sort((a, b) => (a.start_min ?? 0) - (b.start_min ?? 0));
  if (legs.length === 0) {
    return { phase: 'Done', badgeCls: 'badge-ok', label: 'Done', pct: 100, remaining_min: 0, route: '', trailer: null, orders: [] };
  }

  const first = legs[0];
  const last = legs[legs.length - 1];
  const ptStart = first.pre_trip_start_min;
  const ptEnd = first.pre_trip_end_min;
  const hasPreTrip = typeof ptStart === 'number' && typeof ptEnd === 'number' && ptEnd > ptStart;
  const firstStart = Math.min(
    hasPreTrip ? ptStart : Infinity,
    first.load_start_min ?? first.start_min ?? 0,
    first.start_min ?? 0
  );

  const postStart = last.post_trip_start_min;
  const postEnd = last.post_trip_end_min;
  const hasPostTrip = typeof postStart === 'number' && typeof postEnd === 'number' && postEnd > postStart;
  if (hasPostTrip && simTimeMin >= postStart && simTimeMin < postEnd) {
    const span = Math.max(1, postEnd - postStart);
    const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - postStart) / span) * 100)));
    return {
      phase: 'Post-Trip Check',
      badgeCls: 'badge-warn',
      label: `Post-Trip Check (${last.destination_terminal})`,
      pct,
      remaining_min: postEnd - simTimeMin,
      route: last.destination_terminal,
      trailer: last.trailer_unit_number || null,
      orders: []
    };
  }
  const trkFinalEnd = hasPostTrip ? postEnd : (last.end_min ?? 0);
  if (simTimeMin >= trkFinalEnd) {
    return {
      phase: 'Done',
      badgeCls: 'badge-ok',
      label: 'Done',
      pct: 100,
      remaining_min: 0,
      route: last.destination_terminal,
      trailer: last.trailer_unit_number || null,
      orders: []
    };
  }

  if (hasPreTrip && simTimeMin >= ptStart && simTimeMin < ptEnd) {
    const span = Math.max(1, ptEnd - ptStart);
    const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - ptStart) / span) * 100)));
    return {
      phase: 'Pre-Trip Check',
      badgeCls: 'badge-warn',
      label: `Pre-Trip Check (${first.origin_terminal})`,
      pct,
      remaining_min: ptEnd - simTimeMin,
      route: first.origin_terminal,
      trailer: first.trailer_unit_number || null,
      orders: first.carried_order_ids || first.order_ids || []
    };
  }

  if (simTimeMin < firstStart) {
    return {
      phase: 'Waiting',
      badgeCls: 'badge-warn',
      label: 'Waiting',
      pct: 0,
      remaining_min: firstStart - simTimeMin,
      route: first.origin_terminal,
      trailer: first.trailer_unit_number || null,
      orders: first.carried_order_ids || first.order_ids || []
    };
  }

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const ls = leg.load_start_min ?? leg.start_min ?? 0;
    const dep = leg.start_min ?? 0;
    const arr = leg.arrive_min ?? dep;
    const end = leg.end_min ?? arr;
    const orders = leg.carried_order_ids || leg.order_ids || [];
    const route = `${leg.origin_terminal} → ${leg.destination_terminal}`;

    if (simTimeMin < ls) {
      return {
        phase: 'Waiting',
        badgeCls: 'badge-warn',
        label: `Waiting (${leg.origin_terminal})`,
        pct: 0,
        remaining_min: ls - simTimeMin,
        route: leg.origin_terminal,
        trailer: leg.trailer_unit_number || null,
        orders
      };
    }
    if (simTimeMin < dep) {
      const span = Math.max(1, dep - ls);
      const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - ls) / span) * 100)));
      const label = leg.drop_hook_min > 0 && leg.preloaded ? 'Drop & Hook' : (leg.leg_type === 'Empty' ? 'Hookup' : 'Loading');
      return {
        phase: label,
        badgeCls: 'badge-info',
        label: `${label} (${leg.origin_terminal})`,
        pct,
        remaining_min: dep - simTimeMin,
        route,
        trailer: leg.trailer_unit_number || null,
        orders
      };
    }
    if (simTimeMin < arr) {
      const span = Math.max(1, arr - dep);
      const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - dep) / span) * 100)));
      const legLbl = leg.leg_type === 'Bobtail' ? 'Bobtail' : (leg.leg_type === 'Empty' ? 'Empty' : 'Loaded');
      return {
        phase: 'Driving',
        badgeCls: 'badge-info',
        label: `Driving ${legLbl} (${route})`,
        pct,
        remaining_min: arr - simTimeMin,
        route,
        trailer: leg.trailer_unit_number || null,
        orders
      };
    }
    if (simTimeMin < end) {
      const span = Math.max(1, end - arr);
      const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - arr) / span) * 100)));
      return {
        phase: 'Unloading',
        badgeCls: 'badge-warn',
        label: `Unloading (${leg.destination_terminal})`,
        pct,
        remaining_min: end - simTimeMin,
        route: leg.destination_terminal,
        trailer: leg.trailer_unit_number || null,
        orders
      };
    }
  }

  return { phase: 'Done', badgeCls: 'badge-ok', label: 'Done', pct: 100, remaining_min: 0, route: last.destination_terminal, trailer: null, orders: [] };
}

/**
 * Derives an order's live phase inside an active Freight dispatch plan.
 */
export function getOrderLiveState(plan, orderSchedule, simTimeMin) {
  const legs = orderSchedule?.legs || [];
  if (legs.length === 0) {
    return { phase: 'Scheduled', badgeCls: 'badge-warn', label: 'Scheduled', pct: 0, eta_min: orderSchedule?.delivery_min ?? 0 };
  }
  const first = legs[0];
  const last = legs[legs.length - 1];
  const ls = first.load_start_min ?? first.start_min ?? 0;
  const end = last.end_min ?? orderSchedule?.delivery_min ?? 0;

  if (simTimeMin >= end) {
    return { phase: 'Delivered', badgeCls: 'badge-ok', label: 'Delivered', pct: 100, eta_min: end };
  }
  if (simTimeMin < ls) {
    const isPlanSched = plan?.status === 'Scheduled';
    return {
      phase: isPlanSched ? 'Scheduled' : 'Waiting for Pickup',
      badgeCls: isPlanSched ? 'badge-warn' : 'badge-info',
      label: isPlanSched ? 'Scheduled' : 'Waiting for Pickup',
      pct: 0,
      eta_min: end
    };
  }
  for (const leg of legs) {
    const legLs = leg.load_start_min ?? leg.start_min ?? 0;
    const legDep = leg.start_min ?? 0;
    const legArr = leg.arrive_min ?? legDep;
    const legEnd = leg.end_min ?? legArr;
    if (simTimeMin < legDep) {
      return { phase: 'Loading', badgeCls: 'badge-info', label: `Loading (${leg.origin_terminal})`, pct: Math.round(((simTimeMin - legLs) / Math.max(1, legDep - legLs)) * 100), eta_min: end };
    }
    if (simTimeMin < legArr) {
      return { phase: 'In Transit', badgeCls: 'badge-info', label: `In Transit (${leg.origin_terminal} → ${leg.destination_terminal})`, pct: Math.round(((simTimeMin - legDep) / Math.max(1, legArr - legDep)) * 100), eta_min: end };
    }
    if (simTimeMin < legEnd) {
      return { phase: 'Unloading', badgeCls: 'badge-warn', label: `Unloading (${leg.destination_terminal})`, pct: Math.round(((simTimeMin - legArr) / Math.max(1, legEnd - legArr)) * 100), eta_min: end };
    }
  }
  return { phase: 'Delivered', badgeCls: 'badge-ok', label: 'Delivered', pct: 100, eta_min: end };
}

/**
 * Pure helper for Fleet view: derives the real-time displayed activity badge
 * for any Tractor or Trailer without mutating localStorage every second.
 */
export function getLiveUnitActivity(unit, activeDispatches, simTimeMin) {
  if (!unit || unit.status !== 'In Transit') return null;
  const plan = (activeDispatches || []).find(
    (p) => p.plan_code === unit.active_plan_code
  ) || (activeDispatches || []).find(
    (p) => (p.trips || []).some((t) => t.tractor_unit_id === unit.id || t.trailer_unit_id === unit.id)
  );
  if (!plan) {
    return { badgeCls: 'badge-warn', text: `In Transit${unit.active_plan_code ? ` (${unit.active_plan_code})` : ''}` };
  }

  if (unit.category === 'tractor') {
    const st = getTractorLiveState(plan, unit.id, simTimeMin);
    if (st.phase === 'Loading' || st.phase === 'Unloading') {
      const m = st.label.match(/\(([^)]+)\)/);
      const term = m ? m[1] : st.route;
      return {
        badgeCls: 'badge-warn',
        text: `Waiting${term ? ` (${term})` : ''} · ${plan.plan_code}`
      };
    }
    const pctTxt = (st.phase === 'Driving' || st.phase === 'Pre-Trip Check' || st.phase === 'Post-Trip Check') ? ` · ${st.pct}%` : '';
    return {
      badgeCls: st.badgeCls,
      text: `${st.label}${pctTxt} · ${plan.plan_code}`
    };
  }

  // Trailer live activity
  const legs = (plan.trips || [])
    .filter((t) => t.trailer_unit_id === unit.id)
    .sort((a, b) => (a.start_min ?? 0) - (b.start_min ?? 0));
  if (legs.length === 0) {
    return { badgeCls: 'badge-warn', text: `Reserved · ${plan.plan_code}` };
  }
  for (const leg of legs) {
    const ls = leg.load_start_min ?? leg.start_min ?? 0;
    const dep = leg.start_min ?? 0;
    const arr = leg.arrive_min ?? dep;
    const end = leg.end_min ?? arr;
    if (simTimeMin < ls) {
      return { badgeCls: 'badge-warn', text: `Reserved (${leg.origin_terminal}) · ${plan.plan_code}` };
    }
    if (simTimeMin < dep) {
      const lbl = leg.leg_type === 'Empty' ? 'Hookup' : 'Loading';
      return { badgeCls: 'badge-info', text: `${lbl} (${leg.origin_terminal}) · ${plan.plan_code}` };
    }
    if (simTimeMin < arr) {
      const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - dep) / Math.max(1, arr - dep)) * 100)));
      return { badgeCls: 'badge-info', text: `Driving (${leg.origin_terminal} → ${leg.destination_terminal}) · ${pct}% · ${plan.plan_code}` };
    }
    if (simTimeMin < end) {
      return { badgeCls: 'badge-warn', text: `Unloading (${leg.destination_terminal}) · ${plan.plan_code}` };
    }
  }
  return { badgeCls: 'badge-ok', text: `Completed · ${plan.plan_code}` };
}
