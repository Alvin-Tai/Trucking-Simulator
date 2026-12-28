/**
 * V4.8.0 Realistic Load Board Generator & Lifecycle Manager
 * Pure functions driven by sim_time_min (zero background drift when clock is paused).
 */

export const LOAD_BOARD_MIN_SIZE = 17;
export const LOAD_BOARD_MAX_SIZE = 21;
export const LOAD_BOARD_REFILL_INTERVAL_MIN = 15;
const MAX_GCWR_SAFE_PAYLOAD_LBS = 46000;

function randInt(min, max, rng = Math.random) {
  const lo = Math.ceil(Number(min));
  const hi = Math.floor(Number(max));
  if (hi <= lo) return lo;
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function roundTo(val, step) {
  return Math.round(val / step) * step;
}

function pickWeightedCommodity(commodities, rng = Math.random) {
  const total = commodities.reduce((sum, c) => sum + Math.max(1, Number(c.spawn_weight || 1)), 0);
  let r = rng() * total;
  for (const c of commodities) {
    r -= Math.max(1, Number(c.spawn_weight || 1));
    if (r <= 0) return c;
  }
  return commodities[commodities.length - 1];
}

export function getRateForTrailerType(trailerType, settings = {}) {
  if (trailerType === 'Tanker') return Number(settings.tanker_rate_per_lb_mile ?? 0.00014);
  if (trailerType === 'Reefer') return Number(settings.reefer_rate_per_lb_mile ?? 0.00013);
  if (trailerType === 'Grain') return Number(settings.grain_rate_per_lb_mile ?? 0.00011);
  return Number(settings.default_rate_per_lb_mile ?? 0.0001);
}

export function computeLoadMinPhysicalMin(load, settings = {}) {
  const speed = Math.max(1, Number(settings.avg_speed_mph ?? 45));
  const preTrip = Math.max(0, Number(settings.pre_trip_minutes ?? 15));
  const driveMin = Math.round((Number(load.road_distance_miles || 0) / speed) * 60);
  if (load.required_trailer_type === 'Tanker') {
    const gpm = Math.max(1, Number(settings.liquid_pump_rate_gpm ?? 100));
    const pumpMin = Math.round(Number(load.volume_gal || 0) / gpm);
    const base = Math.max(0, Number(settings.base_dock_minutes ?? 15));
    return preTrip + base + pumpMin + driveMin + base + pumpMin;
  }
  const base = Math.max(0, Number(settings.base_dock_minutes ?? 15));
  const perPlt = Math.max(0, Number(settings.minutes_per_pallet ?? 2));
  const dock = base + Number(load.pallet_count || 0) * perPlt;
  return preTrip + dock + driveMin + dock;
}

export function generateLoadOffer(id, { commodities, routing, terminals, settings, simTimeMin, rng = Math.random }) {
  const validTerms = new Set((terminals || []).map((t) => t.code));
  const pool = (commodities || []).filter(Boolean);
  if (pool.length === 0) return null;

  const comm = pickWeightedCommodity(pool, rng);
  const origins = (comm.origin_terminals || []).filter((c) => validTerms.has(c));
  const origin = origins.length > 0 ? origins[randInt(0, origins.length - 1, rng)] : (terminals[0]?.code || 'LA');

  const dests = (comm.dest_terminals || []).filter((c) => validTerms.has(c) && c !== origin);
  const fallbackDests = (terminals || []).map((t) => t.code).filter((c) => c !== origin);
  const destList = dests.length > 0 ? dests : fallbackDests;
  if (destList.length === 0) return null;
  const dest = destList[randInt(0, destList.length - 1, rng)];

  let distInfo;
  try {
    distInfo = routing.getDistance(origin, dest);
  } catch {
    return null;
  }
  const miles = Number(distInfo.distance_miles || 0);
  if (!(miles > 0)) return null;

  const isTanker = comm.trailer_type === 'Tanker';
  const isGrain = comm.trailer_type === 'Grain';
  let weightLbs = 0;
  let volumeCuft = 0;
  let palletCount = 0;
  let volumeGal = null;

  if (isTanker) {
    const density = Math.max(1, Number(comm.density_lb_per_gal || 8.3));
    const maxSafeGal = Math.floor(MAX_GCWR_SAFE_PAYLOAD_LBS / density);
    const lo = Math.min(maxSafeGal, Number(comm.gal_range?.[0] ?? 4500));
    const hi = Math.min(maxSafeGal, Number(comm.gal_range?.[1] ?? 5500));
    volumeGal = roundTo(randInt(lo, Math.max(lo, hi), rng), 100);
    weightLbs = Math.min(MAX_GCWR_SAFE_PAYLOAD_LBS, Math.round(volumeGal * density));
    volumeCuft = 0;
    palletCount = 0;
  } else if (isGrain) {
    const density = Math.max(1, Number(comm.bulk_density_lb_per_cuft || 38));
    const maxSafeCuft = Math.floor(MAX_GCWR_SAFE_PAYLOAD_LBS / density);
    const lo = Math.min(maxSafeCuft, Number(comm.cuft_range?.[0] ?? 900));
    const hi = Math.min(maxSafeCuft, Number(comm.cuft_range?.[1] ?? 1350));
    volumeCuft = roundTo(randInt(lo, Math.max(lo, hi), rng), 10);
    weightLbs = Math.min(MAX_GCWR_SAFE_PAYLOAD_LBS, roundTo(volumeCuft * density, 100));
    palletCount = 0;
  } else {
    palletCount = randInt(comm.pallet_range?.[0] ?? 4, comm.pallet_range?.[1] ?? 12, rng);
    const wPerPlt = randInt(comm.weight_per_pallet_lbs?.[0] ?? 800, comm.weight_per_pallet_lbs?.[1] ?? 1400, rng);
    const cPerPlt = randInt(comm.cuft_per_pallet?.[0] ?? 80, comm.cuft_per_pallet?.[1] ?? 110, rng);
    weightLbs = Math.min(MAX_GCWR_SAFE_PAYLOAD_LBS, roundTo(palletCount * wPerPlt, 100));
    volumeCuft = roundTo(palletCount * cPerPlt, 50);
  }

  const valLo = Number(comm.declared_value_range_usd?.[0] ?? 1000);
  const valHi = Number(comm.declared_value_range_usd?.[1] ?? 10000);
  const declaredValueUsd = roundTo(randInt(valLo, Math.max(valLo, valHi), rng), 100);

  const rate = getRateForTrailerType(comm.trailer_type, settings);
  const revenueUsd = Math.round(weightLbs * miles * rate * 100) / 100;

  // Earliest pickup within next 3 sim hours (15-min rounded)
  const pickupOffsetMin = randInt(0, 12, rng) * 15;
  const earliestPickupMin = Math.floor(simTimeMin) + pickupOffsetMin;

  const baseLoad = {
    road_distance_miles: miles,
    required_trailer_type: comm.trailer_type,
    pallet_count: palletCount,
    volume_gal: volumeGal
  };
  const minPhys = computeLoadMinPhysicalMin(baseLoad, settings);
  const bufferMin = miles < 200
    ? randInt(60, 240, rng)
    : randInt(120, 480, rng);
  const deliveryDueMin = earliestPickupMin + minPhys + roundTo(bufferMin, 15);
  const dueInHours = Math.max(1, Math.round(((deliveryDueMin - simTimeMin) / 60) * 100) / 100);

  // Competitor grab / expiry window: 20 to 90 sim minutes
  const ttlMin = randInt(20, 90, rng);

  return {
    board_id: `LB-${String(id).padStart(4, '0')}`,
    commodity_id: comm.id,
    commodity: comm.name,
    category: comm.category || 'Freight',
    required_trailer_type: comm.trailer_type,
    required_trailer_subtype: comm.trailer_subtype || null,
    temp_mode: comm.trailer_type === 'Reefer' ? (comm.temp_mode || 'Chilled') : null,
    load_class: comm.load_class || (comm.dedicated_only ? 'FTL' : 'LTL'),
    dedicated_only: Boolean(comm.dedicated_only || comm.trailer_type === 'Tanker' || comm.trailer_type === 'Grain'),
    weight_lbs: weightLbs,
    volume_cuft: volumeCuft,
    pallet_count: palletCount,
    volume_gal: volumeGal,
    declared_value_usd: declaredValueUsd,
    origin_terminal: origin,
    destination_terminal: dest,
    road_distance_miles: miles,
    rate_per_lb_mile: rate,
    rate_multiplier: 1.0, // reserved for future spot-market fluctuation
    revenue_usd: revenueUsd,
    pickup_at_min: earliestPickupMin,
    earliest_pickup_min: earliestPickupMin,
    delivery_due_min: deliveryDueMin,
    due_in_hours: dueInHours,
    posted_at_min: simTimeMin,
    expires_at_min: simTimeMin + ttlMin
  };
}

export function syncLoadBoardState(boardState, { commodities, routing, terminals, settings, simTimeMin, rng = Math.random }) {
  const board = boardState && typeof boardState === 'object'
    ? boardState
    : { loads: [], next_refill_min: 0, target_size: 15, next_id: 1, last_synced_sim_min: null };
  if (!Array.isArray(board.loads)) board.loads = [];
  if (!Number.isFinite(Number(board.next_id)) || board.next_id < 1) board.next_id = 1;
  if (!Number.isFinite(Number(board.target_size))) {
    board.target_size = randInt(LOAD_BOARD_MIN_SIZE, LOAD_BOARD_MAX_SIZE, rng);
  }
  if (!Number.isFinite(Number(board.next_refill_min))) board.next_refill_min = 0;

  const hasBeenSynced = board.last_synced_sim_min !== null
    && board.last_synced_sim_min !== undefined
    && Number.isFinite(Number(board.last_synced_sim_min));

  // Never reshuffle, expire, or refill when simulation time has not advanced (e.g. paused page reload).
  if (hasBeenSynced && simTimeMin <= Number(board.last_synced_sim_min) + 1e-6) {
    return { board, changed: false, expiredCount: 0, addedCount: 0 };
  }

  const beforeLen = board.loads.length;
  board.loads = board.loads.filter((l) => {
    const claimAt = Number(l.expires_at_min ?? 0);
    const pickupAt = Number(l.earliest_pickup_min ?? Infinity);
    return claimAt > simTimeMin + 1e-6 && pickupAt >= simTimeMin - 1e-6;
  });
  const expiredCount = beforeLen - board.loads.length;
  let addedCount = 0;

  const needsInitialFill = !hasBeenSynced && board.loads.length < LOAD_BOARD_MIN_SIZE;
  const dueForRefill = simTimeMin + 1e-6 >= Number(board.next_refill_min);

  if (needsInitialFill || dueForRefill) {
    if (dueForRefill || !hasBeenSynced) {
      board.target_size = randInt(LOAD_BOARD_MIN_SIZE, LOAD_BOARD_MAX_SIZE, rng);
      board.next_refill_min = simTimeMin + LOAD_BOARD_REFILL_INTERVAL_MIN;
    }
    const baseTarget = Math.max(LOAD_BOARD_MIN_SIZE, Math.min(LOAD_BOARD_MAX_SIZE, Number(board.target_size)));
    // On scheduled refills, keep surviving loads and add at least 1 new load when below MAX.
    const target = dueForRefill && board.loads.length < LOAD_BOARD_MAX_SIZE
      ? Math.min(LOAD_BOARD_MAX_SIZE, Math.max(baseTarget, board.loads.length + 1))
      : baseTarget;
    let guard = 0;
    while (board.loads.length < target && guard < 40) {
      guard++;
      const offer = generateLoadOffer(board.next_id++, { commodities, routing, terminals, settings, simTimeMin, rng });
      if (offer) {
        board.loads.push(offer);
        addedCount++;
      }
    }
  }

  board.last_synced_sim_min = simTimeMin;

  return {
    board,
    changed: expiredCount > 0 || addedCount > 0,
    expiredCount,
    addedCount
  };
}
