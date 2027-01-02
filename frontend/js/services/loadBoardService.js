/**
 * V6.0.0 Realistic Load Board Generator & Lifecycle Manager
 * Pure functions driven by sim_time_min (zero background drift when clock is paused).
 * Integrates seasons, monthly freight cycles, holidays, strict/storage produce windows,
 * LTL/FTL/Both load classes, and spot-market rate fluctuations with a 0.90x floor.
 */

import { calendarFromAbsDay } from './clockService.js';
import { getSeasonForMonth, RATE_MULTIPLIER_FLOOR } from './seasonService.js';
import { getActiveHolidayContext } from './holidayService.js';
import { snapMinToOpenGate } from './terminalGateService.js';

export const LOAD_BOARD_MIN_SIZE = 35;
export const LOAD_BOARD_MAX_SIZE = 45;
export const LOAD_BOARD_REFILL_INTERVAL_MIN = 15;
export const CORRIDOR_WAVE_DURATION_MIN = 1440; // 1 real calendar day (24h)
export const CORRIDOR_WAVE_SHARE = 0.70;
export const LTL_RATE_MULTIPLIER = 1.85;   // Standard US LTL linehaul premium vs FTL per lb-mile
export const LTL_MIN_CHARGE_USD = 185;     // Standard CA regional LTL minimum charge
const MAX_GCWR_SAFE_PAYLOAD_LBS = 46000;

export const CA_FREIGHT_CORRIDORS = [
  { id: 'i5_nb',      label: 'I-5 / SR-99 Northbound',  origins: ['LA', 'LB'],                         dests: ['FRS', 'STK', 'SAC', 'SF', 'OAK'] },
  { id: 'i5_sb',      label: 'I-5 / SR-99 Southbound',  origins: ['FRS', 'STK', 'SAC', 'SF', 'OAK'],   dests: ['LA', 'LB', 'SD'] },
  { id: 'socal_port', label: 'SoCal Port & Basin',      origins: ['LA', 'LB', 'SD'],                   dests: ['LA', 'LB', 'SD'] },
  { id: 'bay_valley', label: 'Bay Area ↔ Valley',       origins: ['SF', 'OAK', 'STK', 'SAC', 'FRS'],   dests: ['SF', 'OAK', 'STK', 'SAC', 'FRS'] },
];

export function getSeasonalCorridorWeights(monthNumber = 1, holidayCtx = null) {
  const m = Number(monthNumber) || 1;
  const isAgPeak = m >= 5 && m <= 10;          // Central Valley harvest peak (May-Oct)
  const isPortPeak = m >= 8 && m <= 11;        // Back-to-school / Black Friday / Xmas imports (Aug-Nov)
  const isWinterLull = m === 1 || m === 2;     // Post-holiday retail lull (Jan-Feb)
  const hasHolidaySurge = Boolean(holidayCtx && (holidayCtx.surgeIds?.size > 0 || holidayCtx.rateMult > 1.02));

  return {
    i5_nb: Math.max(0.4, 1.3 + (isPortPeak ? 1.1 : 0) + (hasHolidaySurge ? 0.9 : 0) + (isWinterLull ? -0.2 : 0)),
    i5_sb: Math.max(0.4, 1.1 + (isAgPeak ? 1.2 : 0) + (isWinterLull ? 0.1 : 0)),
    socal_port: Math.max(0.4, 1.0 + (isPortPeak ? 0.7 : 0) + (hasHolidaySurge ? 0.5 : 0)),
    bay_valley: Math.max(0.4, 0.9 + (isAgPeak ? 0.6 : 0)),
  };
}

export function pickActiveCorridorIds(rng = Math.random, count = 2, simTimeMin = 0) {
  const absDay = Math.floor(Math.max(0, Number(simTimeMin) || 0) / 1440);
  const cal = calendarFromAbsDay(absDay);
  const holidayCtx = getActiveHolidayContext(cal.monthNumber, cal.dayOfYear);
  const weights = getSeasonalCorridorWeights(cal.monthNumber, holidayCtx);

  const pool = CA_FREIGHT_CORRIDORS.map((c) => ({ id: c.id, w: Number(weights[c.id] || 1.0) }));
  const picked = [];
  while (picked.length < Math.min(count, pool.length)) {
    const total = pool.reduce((s, x) => s + x.w, 0);
    let r = rng() * total;
    let pickIdx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].w;
      if (r <= 0) { pickIdx = i; break; }
    }
    picked.push(pool.splice(pickIdx, 1)[0].id);
  }
  return picked;
}

function randInt(min, max, rng = Math.random) {
  const lo = Math.ceil(Number(min));
  const hi = Math.floor(Number(max));
  if (hi <= lo) return lo;
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function roundTo(val, step) {
  return Math.round(val / step) * step;
}

export function getEffectiveCommodityWeight(comm, monthNumber, holidayCtx) {
  if (!comm) return 0;
  let w = Math.max(0.1, Number(comm.spawn_weight || 1));

  // Holiday-only commodities spawn strictly inside their pre-holiday/holiday window
  if (comm.holiday_only) {
    if (!holidayCtx?.onlyIds?.has(comm.id)) return 0;
    w *= 2.0;
  }

  // Seasonal produce rules
  if (comm.season_type && Array.isArray(comm.active_months)) {
    const inSeason = comm.active_months.includes(monthNumber);
    if (!inSeason) {
      if (comm.season_type === 'strict_seasonal') return 0;
      const offMult = Number(comm.offseason_spawn_mult ?? 0.2);
      if (offMult <= 0) return 0;
      w *= offMult;
    } else if (Array.isArray(comm.peak_months) && comm.peak_months.includes(monthNumber)) {
      w *= 1.6;
    }
  }

  // Holiday surge items (always exist, spike 3x during pre-holiday/holiday window)
  if (holidayCtx?.surgeIds?.has(comm.id)) {
    w *= 3.0;
  }

  // Post-Lunar-New-Year port import lull (2 weeks)
  if (holidayCtx?.postLnyLull && (comm.id === 'imp_electronics_ltl' || comm.id === 'imp_electronics_ftl')) {
    w *= 0.45;
  }

  return w;
}

function pickWeightedCommodity(commodities, monthNumber, holidayCtx, rng = Math.random) {
  const weighted = [];
  let total = 0;
  for (const c of commodities) {
    const w = getEffectiveCommodityWeight(c, monthNumber, holidayCtx);
    if (w > 0) {
      weighted.push({ c, w });
      total += w;
    }
  }
  if (weighted.length === 0) return null;
  let r = rng() * total;
  for (const item of weighted) {
    r -= item.w;
    if (r <= 0) return item.c;
  }
  return weighted[weighted.length - 1].c;
}

export function getRateForTrailerType(trailerType, settings = {}) {
  if (trailerType === 'Tanker') return Number(settings.tanker_rate_per_lb_mile ?? 0.000155);
  if (trailerType === 'Reefer') return Number(settings.reefer_rate_per_lb_mile ?? 0.000145);
  if (trailerType === 'Grain') return Number(settings.grain_rate_per_lb_mile ?? 0.000125);
  return Number(settings.default_rate_per_lb_mile ?? 0.000115);
}

export function computeLoadMinPhysicalMin(load, settings = {}) {
  const speed = Math.max(1, Number(settings.avg_speed_mph ?? 45));
  const preTrip = Math.max(0, Number(settings.pre_trip_minutes ?? 15));
  const driveMin = Math.round((Number(load.road_distance_miles || 0) / speed) * 60);
  const origPort = load.origin_terminal === 'LB' || load.origin_terminal === 'OAK';
  const destPort = load.destination_terminal === 'LB' || load.destination_terminal === 'OAK';
  const estQueueMin = (load.origin_terminal ? (origPort ? 30 : 10) : 0) + (load.destination_terminal ? (destPort ? 30 : 10) : 0);
  let baseTotal;
  if (load.required_trailer_type === 'Tanker') {
    const gpm = Math.max(1, Number(settings.liquid_pump_rate_gpm ?? 100));
    const pumpMin = Math.round(Number(load.volume_gal || 0) / gpm);
    const base = Math.max(0, Number(settings.base_dock_minutes ?? 15));
    baseTotal = preTrip + base + pumpMin + driveMin + base + pumpMin + estQueueMin;
  } else {
    const base = Math.max(0, Number(settings.base_dock_minutes ?? 15));
    const perPlt = Math.max(0, Number(settings.minutes_per_pallet ?? 2));
    const dock = base + Number(load.pallet_count || 0) * perPlt;
    baseTotal = preTrip + dock + driveMin + dock + estQueueMin;
  }
  // V7.4.5: Account for mandatory FMCSA HOS breaks/resets so long-haul Load Board deadlines are physically achievable
  let hosExtra = 0;
  if (driveMin > 480) hosExtra += 30;                  // 30m break after 8h driving
  if (driveMin > 660 || baseTotal > 840) hosExtra += 600; // 10h off-duty reset when > 11h drive or > 14h window
  return baseTotal + hosExtra;
}

export function generateLoadOffer(id, { commodities, routing, terminals, settings, simTimeMin, rng = Math.random, activeCorridors = null }) {
  const validTerms = new Set((terminals || []).map((t) => t.code));
  const pool = (commodities || []).filter(Boolean);
  if (pool.length === 0) return null;

  const absDay = Math.max(0, Math.floor(Number(simTimeMin || 0) / 1440));
  const cal = calendarFromAbsDay(absDay);
  const season = getSeasonForMonth(cal.monthIdx);
  const monthNumber = cal.monthIdx + 1;
  const holidayCtx = getActiveHolidayContext(absDay);

  const comm = pickWeightedCommodity(pool, monthNumber, holidayCtx, rng);
  if (!comm) return null;

  const origins = (comm.origin_terminals || []).filter((c) => validTerms.has(c));
  const rawDests = (comm.dest_terminals || []).filter((c) => validTerms.has(c));
  const allValidCodes = (terminals || []).map((t) => t.code);
  const baseOrigins = origins.length > 0 ? origins : allValidCodes;
  const baseDests = rawDests.length > 0 ? rawDests : allValidCodes;

  // V7.2.0: Route ~70% of loads along 2 active CA freight wave corridors (respecting commodity O-D bounds)
  let origin = null;
  let dest = null;
  if (Array.isArray(activeCorridors) && activeCorridors.length > 0 && rng() < CORRIDOR_WAVE_SHARE) {
    const corrMatches = [];
    for (const cid of activeCorridors) {
      const corr = CA_FREIGHT_CORRIDORS.find((c) => c.id === cid);
      if (!corr) continue;
      for (const o of corr.origins) {
        if (!baseOrigins.includes(o)) continue;
        for (const d of corr.dests) {
          if (d !== o && baseDests.includes(d)) corrMatches.push([o, d]);
        }
      }
    }
    if (corrMatches.length > 0) {
      const pair = corrMatches[randInt(0, corrMatches.length - 1, rng)];
      origin = pair[0];
      dest = pair[1];
    }
  }

  if (!origin || !dest) {
    origin = baseOrigins.length > 0 ? baseOrigins[randInt(0, baseOrigins.length - 1, rng)] : (terminals[0]?.code || 'LA');
    const destList = baseDests.filter((c) => c !== origin);
    const fallbackDests = allValidCodes.filter((c) => c !== origin);
    const finalDests = destList.length > 0 ? destList : fallbackDests;
    if (finalDests.length === 0) return null;
    dest = finalDests[randInt(0, finalDests.length - 1, rng)];
  }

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

  // Resolve LTL / FTL from load_class_options (supports LTL-only, FTL-only, or Both)
  const rawOptions = Array.isArray(comm.load_class_options) && comm.load_class_options.length > 0
    ? comm.load_class_options
    : [comm.load_class || (comm.dedicated_only ? 'FTL' : 'LTL')];
  const chosenLoadClass = (isTanker || isGrain)
    ? 'FTL'
    : rawOptions[randInt(0, rawOptions.length - 1, rng)];
  const isDedicated = isTanker || isGrain || chosenLoadClass === 'FTL' || Boolean(comm.dedicated_only);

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
    let pLo = Number(comm.pallet_range?.[0] ?? 4);
    let pHi = Number(comm.pallet_range?.[1] ?? 12);
    // Scale pallet range realistically when a dual-class commodity spawns as FTL
    if (chosenLoadClass === 'FTL' && pHi < 20) {
      pLo = 20;
      pHi = 26;
    }
    palletCount = randInt(pLo, Math.max(pLo, pHi), rng);
    const wPerPlt = randInt(comm.weight_per_pallet_lbs?.[0] ?? 800, comm.weight_per_pallet_lbs?.[1] ?? 1400, rng);
    const cPerPlt = randInt(comm.cuft_per_pallet?.[0] ?? 80, comm.cuft_per_pallet?.[1] ?? 110, rng);
    weightLbs = Math.min(MAX_GCWR_SAFE_PAYLOAD_LBS, roundTo(palletCount * wPerPlt, 100));
    volumeCuft = roundTo(palletCount * cPerPlt, 50);
  }

  const valLo = Number(comm.declared_value_range_usd?.[0] ?? 1000);
  const valHi = Number(comm.declared_value_range_usd?.[1] ?? 10000);
  const declaredValueUsd = roundTo(randInt(valLo, Math.max(valLo, valHi), rng), 100);

  // V6.0.0 Seasonal, holiday & spot-market pricing with 0.90x floor
  const baseRate = getRateForTrailerType(comm.trailer_type, settings);
  const isPeakProduce = Boolean(Array.isArray(comm.peak_months) && comm.peak_months.includes(monthNumber));
  const peakMult = isPeakProduce ? Number(comm.peak_rate_mult ?? 1.15) : 1.0;
  const isHolidayItem = Boolean(holidayCtx.onlyIds.has(comm.id) || holidayCtx.surgeIds.has(comm.id));
  const holidayMult = isHolidayItem ? holidayCtx.rateMult : 1.0;
  const lullMult = holidayCtx.postLnyLull ? 0.94 : 1.0;

  const baseMarketMult = Math.max(
    RATE_MULTIPLIER_FLOOR,
    season.monthMultiplier * peakMult * holidayMult * lullMult
  );
  // Spot fluctuation ±10% around the seasonal/holiday base (keeps >= 0.90x floor)
  const spotJitter = 0.90 + rng() * 0.20;
  const rateMultiplier = Math.round(Math.max(RATE_MULTIPLIER_FLOOR, baseMarketMult * spotJitter) * 100) / 100;
  const isLtl = !isDedicated && chosenLoadClass === 'LTL';
  const effectiveRate = baseRate * rateMultiplier * (isLtl ? LTL_RATE_MULTIPLIER : 1.0);
  const rawRevenue = Math.round(weightLbs * miles * effectiveRate * 100) / 100;
  const revenueUsd = isLtl ? Math.max(LTL_MIN_CHARGE_USD, rawRevenue) : rawRevenue;
  const minChargeApplied = Boolean(isLtl && rawRevenue < LTL_MIN_CHARGE_USD);

  const marketTags = [];
  if (comm.holiday_only) marketTags.push('Holiday Only');
  else if (holidayCtx.surgeIds.has(comm.id)) marketTags.push('Holiday Surge');
  if (isPeakProduce) marketTags.push('Peak Season');
  else if (comm.season_type) marketTags.push('Seasonal');

  // V7.3.0 Realistic front-loaded 3-tier pickup horizon (0-18h):
  // 40% immediate spot (0-3h), 35% later today (3-8h), 25% next-day pre-book (8-18h)
  const tierRoll = rng();
  let pickupWindowBucket = '0-3h';
  let pickupOffsetMin = 0;
  let ttlMin = 60;
  if (tierRoll < 0.40) {
    pickupWindowBucket = '0-3h';
    pickupOffsetMin = randInt(0, 12, rng) * 15;
    ttlMin = randInt(20, 90, rng);
  } else if (tierRoll < 0.75) {
    pickupWindowBucket = '3-8h';
    pickupOffsetMin = randInt(13, 32, rng) * 15;
    ttlMin = randInt(45, 120, rng);
  } else {
    pickupWindowBucket = '8-18h';
    pickupOffsetMin = randInt(33, 72, rng) * 15;
    ttlMin = randInt(90, 240, rng);
  }
  const rawEarliestPickupMin = Math.floor(simTimeMin) + pickupOffsetMin;
  const earliestPickupMin = snapMinToOpenGate(origin, rawEarliestPickupMin);
  const isStrictAppt = comm.trailer_type === 'Reefer' || origin === 'LB' || origin === 'OAK' || dest === 'LB' || dest === 'OAK';
  const appointmentType = isStrictAppt ? 'Appt' : 'FCFS';
  const pickupSpanMin = isStrictAppt ? randInt(4, 8, rng) * 15 : randInt(8, 16, rng) * 15; // Appt: 1-2h, FCFS: 2-4h
  const pickupWindowEndMin = earliestPickupMin + pickupSpanMin;

  const baseLoad = {
    road_distance_miles: miles,
    required_trailer_type: comm.trailer_type,
    pallet_count: palletCount,
    volume_gal: volumeGal
  };
  const minPhys = computeLoadMinPhysicalMin(baseLoad, settings);
  const bufferMin = isLtl
    ? (miles < 200 ? randInt(120, 300, rng) : randInt(240, 600, rng))
    : (miles < 200 ? randInt(60, 240, rng) : randInt(120, 480, rng));
  const rawDeliveryDueMin = earliestPickupMin + minPhys + roundTo(bufferMin, 15);
  const deliveryDueMin = snapMinToOpenGate(dest, rawDeliveryDueMin);
  const deliverySpanMin = isStrictAppt ? randInt(4, 8, rng) * 15 : randInt(8, 24, rng) * 15; // Appt: 1-2h, FCFS: 2-6h
  const deliveryEarliestMin = Math.max(earliestPickupMin + Math.max(30, Math.round(minPhys * 0.5)), deliveryDueMin - deliverySpanMin);
  const dueInHours = Math.max(1, Math.round(((deliveryDueMin - simTimeMin) / 60) * 100) / 100);

  // ttlMin is tiered above by pickup_window_bucket

  return {
    board_id: `LB-${String(id).padStart(4, '0')}`,
    pickup_window_bucket: pickupWindowBucket,
    commodity_id: comm.id,
    commodity: comm.name,
    category: comm.category || 'Freight',
    required_trailer_type: comm.trailer_type,
    required_trailer_subtype: comm.trailer_subtype || null,
    temp_mode: comm.trailer_type === 'Reefer' ? (comm.temp_mode || 'Chilled') : null,
    load_class: chosenLoadClass,
    dedicated_only: isDedicated,
    weight_lbs: weightLbs,
    volume_cuft: volumeCuft,
    pallet_count: palletCount,
    volume_gal: volumeGal,
    declared_value_usd: declaredValueUsd,
    origin_terminal: origin,
    destination_terminal: dest,
    road_distance_miles: miles,
    rate_per_lb_mile: effectiveRate,
    base_rate_per_lb_mile: baseRate,
    rate_multiplier: rateMultiplier,
    min_charge_applied: minChargeApplied,
    season_id: season.id,
    market_tags: marketTags,
    revenue_usd: revenueUsd,
    appointment_type: appointmentType,
    pickup_at_min: earliestPickupMin,
    earliest_pickup_min: earliestPickupMin,
    pickup_window_end_min: pickupWindowEndMin,
    delivery_earliest_min: deliveryEarliestMin,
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
  const curDayBucket = Math.floor(Math.max(0, Number(simTimeMin) || 0) / CORRIDOR_WAVE_DURATION_MIN);
  if (!Array.isArray(board.active_corridors) || board.active_corridors.length === 0
      || board.corridor_day_bucket !== curDayBucket) {
    board.active_corridors = pickActiveCorridorIds(rng, 2, simTimeMin);
    board.corridor_day_bucket = curDayBucket;
    board.corridor_wave_until_min = (curDayBucket + 1) * CORRIDOR_WAVE_DURATION_MIN;
  }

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
      const offer = generateLoadOffer(board.next_id++, { commodities, routing, terminals, settings, simTimeMin, rng, activeCorridors: board.active_corridors });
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
