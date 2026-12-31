/**
 * V7.0.0 Driver Roster & 30-Minute Hiring Board Service
 *
 * Enforces:
 * - Two driver types:
 *     * Local: home_terminal centered, Day Cab ONLY, slip-seating allowed (multiple Local drivers can drive the same Day Cab)
 *     * OTR:   fixed 1:1 assignment to a Sleeper tractor (unbind/reassign allowed only when idle/maintenance/sold)
 * - No driver -> tractor cannot be dispatched or repositioned
 * - Driver can ONLY operate tractors located at the driver's current terminal
 * - HOS clocks live strictly on the driver object
 */

import { HOS_MAX_DRIVE_MIN } from './hosService.js';

export const DRIVER_BOARD_REFRESH_MIN = 30;
export const DRIVER_BOARD_TARGET_COUNT = 6;

const FIRST_NAMES = [
  'James', 'Maria', 'Carlos', 'David', 'Sarah', 'Kevin', 'Elena', 'Marcus',
  'Tyler', 'Hannah', 'Miguel', 'Rachel', 'Brian', 'Ashley', 'Daniel', 'Sofia',
  'Robert', 'Lisa', 'Anthony', 'Nicole', 'Jose', 'Amanda', 'Ryan', 'Lauren'
];

const LAST_NAMES = [
  'Miller', 'Garcia', 'Rodriguez', 'Davis', 'Martinez', 'Hernandez', 'Lopez', 'Gonzalez',
  'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee',
  'Perez', 'Thompson', 'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis'
];

export function createDriverRecord({
  id,
  name,
  type,
  home_terminal,
  current_terminal = null,
  experience_years = 3,
  driver_cpm = 0.65,
  assigned_tractor_id = null,
  hired_at_min = 0
}) {
  const normType = type === 'OTR' ? 'OTR' : 'Local';
  return {
    id,
    name: name || `Driver #${id}`,
    type: normType,
    home_terminal: home_terminal || 'LA',
    current_terminal: current_terminal || home_terminal || 'LA',
    experience_years: Math.max(0, Math.round(Number(experience_years) || 0)),
    driver_cpm: Math.round((Number(driver_cpm) || 0.65) * 100) / 100,
    assigned_tractor_id: normType === 'OTR' ? (assigned_tractor_id ?? null) : null,
    status: 'Available', // 'Available' | 'Driving' | 'Resting' | 'On Break'
    hired_at_min: Number(hired_at_min) || 0,
    // HOS clocks strictly bound to the person
    hos_drive_used_min: 0,
    hos_window_used_min: 0,
    hos_since_break_min: 0,
    hos_cycle_days: [0, 0, 0, 0, 0, 0, 0, 0],
    hos_rest_until_min: 0,
    hos_rest_reason: null,
    hos_rest_location: null,
  };
}

export function createInitialDriverForTractor(tractor, nextId, rng = Math.random) {
  const isSleeper = String(tractor?.cab_type || '').toLowerCase().includes('sleeper');
  const first = FIRST_NAMES[nextId % FIRST_NAMES.length];
  const last = LAST_NAMES[(nextId * 7 + 3) % LAST_NAMES.length];
  return createDriverRecord({
    id: nextId,
    name: `${first} ${last}`,
    type: isSleeper ? 'OTR' : 'Local',
    home_terminal: tractor?.current_terminal || 'LA',
    current_terminal: tractor?.current_terminal || 'LA',
    experience_years: 2 + Math.floor(rng() * 8),
    driver_cpm: isSleeper ? 0.68 : 0.64,
    assigned_tractor_id: isSleeper ? tractor.id : null,
    hired_at_min: 0
  });
}

export function generateDriverOffer(boardId, terminals = [], simTimeMin = 0, rng = Math.random) {
  const first = FIRST_NAMES[Math.floor(rng() * FIRST_NAMES.length)];
  const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
  const type = rng() < 0.5 ? 'Local' : 'OTR';
  const tmList = Array.isArray(terminals) && terminals.length > 0 ? terminals : [{ code: 'LA' }];
  const home = tmList[Math.floor(rng() * tmList.length)].code;
  const exp = 1 + Math.floor(rng() * 14);
  const cpmBase = type === 'OTR' ? 0.62 : 0.60;
  const driver_cpm = Math.round((cpmBase + Math.min(0.18, exp * 0.01) + (rng() - 0.5) * 0.04) * 100) / 100;
  return {
    board_id: `DRV-${String(boardId).padStart(4, '0')}`,
    name: `${first} ${last}`,
    type,
    home_terminal: home,
    experience_years: exp,
    driver_cpm,
    posted_at_min: Math.floor(Number(simTimeMin) || 0),
    expires_at_min: Math.floor(Number(simTimeMin) || 0) + DRIVER_BOARD_REFRESH_MIN,
  };
}

export function ensureDriverBoard(state, terminals = [], simTimeMin = 0, rng = Math.random) {
  if (!state) return { refreshed: false, offers: [] };
  if (!state.driver_board) {
    state.driver_board = { last_refresh_min: -DRIVER_BOARD_REFRESH_MIN, next_id: 1, offers: [] };
  }
  const board = state.driver_board;
  const now = Math.floor(Math.max(0, Number(simTimeMin) || 0));
  const needsRefresh = !Array.isArray(board.offers)
    || board.offers.length === 0
    || (now - Number(board.last_refresh_min ?? -DRIVER_BOARD_REFRESH_MIN)) >= DRIVER_BOARD_REFRESH_MIN;

  if (!needsRefresh) return { refreshed: false, offers: board.offers };

  const offers = [];
  for (let i = 0; i < DRIVER_BOARD_TARGET_COUNT; i++) {
    const id = Number(board.next_id || 1);
    board.next_id = id + 1;
    offers.push(generateDriverOffer(id, terminals, now, rng));
  }
  board.offers = offers;
  board.last_refresh_min = now;
  return { refreshed: true, offers };
}

export function hireDriverFromBoard(state, boardId, simTimeMin = 0) {
  const board = state?.driver_board;
  if (!board || !Array.isArray(board.offers)) return { error: 'Driver board unavailable.' };
  const idx = board.offers.findIndex((o) => o.board_id === boardId);
  if (idx < 0) return { error: 'Driver candidate no longer available.' };
  const [offer] = board.offers.splice(idx, 1);
  if (!Array.isArray(state.drivers)) state.drivers = [];
  const nextId = state.drivers.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0) + 1;
  const drv = createDriverRecord({
    id: nextId,
    name: offer.name,
    type: offer.type,
    home_terminal: offer.home_terminal,
    current_terminal: offer.home_terminal,
    experience_years: offer.experience_years,
    driver_cpm: offer.driver_cpm,
    assigned_tractor_id: null,
    hired_at_min: simTimeMin
  });
  state.drivers.push(drv);
  return { driver: drv };
}

export function dismissDriver(state, driverId) {
  if (!Array.isArray(state?.drivers)) return { error: 'No drivers found.' };
  const idx = state.drivers.findIndex((d) => Number(d.id) === Number(driverId));
  if (idx < 0) return { error: 'Driver not found.' };
  const d = state.drivers[idx];
  if (d.status !== 'Available') return { error: `${d.name} is currently ${d.status} and cannot be dismissed.` };
  state.drivers.splice(idx, 1);
  return { dismissed: d };
}

export function assignOtrDriverToTractor(state, driverId, tractorId) {
  const drivers = Array.isArray(state?.drivers) ? state.drivers : [];
  const units = Array.isArray(state?.equipment_units) ? state.equipment_units : [];
  const drv = drivers.find((d) => Number(d.id) === Number(driverId));
  const trk = units.find((u) => Number(u.id) === Number(tractorId) && u.category === 'tractor');
  if (!drv) return { error: 'Driver not found.' };
  if (!trk) return { error: 'Tractor not found.' };
  if (drv.type !== 'OTR') return { error: 'Only OTR drivers can be permanently assigned to a tractor.' };
  const isSleeper = String(trk.cab_type || '').toLowerCase().includes('sleeper');
  if (!isSleeper) return { error: 'OTR drivers must be assigned to a Sleeper tractor.' };
  if (drv.current_terminal !== trk.current_terminal) {
    return { error: `Driver (${drv.current_terminal}) and tractor (${trk.current_terminal}) must be at the same terminal.` };
  }
  const existing = drivers.find((d) => Number(d.id) !== Number(drv.id) && Number(d.assigned_tractor_id) === Number(trk.id));
  if (existing) {
    return { error: `${trk.unit_number} is already assigned to ${existing.name}. Unbind first.` };
  }
  drv.assigned_tractor_id = trk.id;
  return { driver: drv, tractor: trk };
}

export function unbindOtrDriver(state, driverId) {
  const drivers = Array.isArray(state?.drivers) ? state.drivers : [];
  const drv = drivers.find((d) => Number(d.id) === Number(driverId));
  if (!drv) return { error: 'Driver not found.' };
  if (drv.status !== 'Available') return { error: `${drv.name} is currently ${drv.status} and cannot be unbound.` };
  drv.assigned_tractor_id = null;
  return { driver: drv };
}

/**
 * Find an eligible driver for a tractor at its current terminal.
 * Enforces:
 * - No driver -> null (cannot dispatch/reposition)
 * - Same terminal strictly required
 * - OTR -> only the fixed-bound driver
 * - Local -> Day Cab only (slip-seating: picks available Local driver with most remaining drive time)
 */
export function findEligibleDriverForTractor(state, tractor, simTimeMin = 0) {
  if (!state || !tractor) return null;
  const drivers = Array.isArray(state.drivers) ? state.drivers : [];
  const now = Math.max(0, Number(simTimeMin) || 0);
  const isSleeper = String(tractor.cab_type || '').toLowerCase().includes('sleeper');

  if (isSleeper) {
    const bound = drivers.find((d) => (
      d.type === 'OTR'
      && Number(d.assigned_tractor_id) === Number(tractor.id)
      && d.current_terminal === tractor.current_terminal
      && d.status === 'Available'
      && (Number(d.hos_rest_until_min) || 0) <= now
    ));
    return bound || null;
  }

  // Day Cab: any available Local driver currently at the tractor's terminal (slip-seating)
  const candidates = drivers
    .filter((d) => (
      d.type === 'Local'
      && d.current_terminal === tractor.current_terminal
      && d.status === 'Available'
      && (Number(d.hos_rest_until_min) || 0) <= now
    ))
    .sort((a, b) => (Number(a.hos_drive_used_min) || 0) - (Number(b.hos_drive_used_min) || 0));

  return candidates[0] || null;
}

/**
 * Build "By Driver" summary rows for both Freight Dispatch and Equipment Repositioning previews.
 */
export function buildByDriverPlanRows(trips = [], state = null, simTimeMin = 0) {
  const drivers = Array.isArray(state?.drivers) ? state.drivers : [];
  const units = Array.isArray(state?.equipment_units) ? state.equipment_units : [];
  const grouped = new Map();

  for (const trip of trips || []) {
    const trk = units.find((u) => Number(u.id) === Number(trip.tractor_unit_id));
    const drv = trip.driver_id != null
      ? drivers.find((d) => Number(d.id) === Number(trip.driver_id))
      : findEligibleDriverForTractor(state, trk, simTimeMin);
    const key = drv ? `d_${drv.id}` : `u_${trip.tractor_unit_id || 'none'}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        driverName: drv ? drv.name : 'Unassigned',
        driverType: drv ? drv.type : '—',
        homeTerminal: drv ? drv.home_terminal : '—',
        tractor: trip.tractor_unit_number || trk?.unit_number || '—',
        legs: [],
        driveMin: 0,
        missingDriver: !drv,
        hosRemainingDriveMin: drv ? Math.max(0, HOS_MAX_DRIVE_MIN - (Number(drv.hos_drive_used_min) || 0)) : 0,
      });
    }
    const row = grouped.get(key);
    const segLabel = `${trip.origin_terminal || '?'} → ${trip.destination_terminal || '?'}${trip.leg_type ? ` (${trip.leg_type})` : ''}`;
    row.legs.push(segLabel);
    row.driveMin += Math.round(Number(trip.drive_min ?? trip.total_duration_min ?? 0));
  }

  return [...grouped.values()];
}
