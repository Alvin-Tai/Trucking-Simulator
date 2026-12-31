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
