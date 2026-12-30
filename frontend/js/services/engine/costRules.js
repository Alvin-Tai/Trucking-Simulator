/**
 * Cost, payload/GCWR rules, settings helpers, and physical feasibility checks.
 */

export function calculateTripCost({
  weight_lbs,
  loaded_miles,
  empty_miles,
  rate_per_lb_mile,
  driver_cpm,
  diesel_price,
  tractor_mpg,
  trailer_fuel_bonus_pct = 0,
  revenue_override_usd = null
}) {
  if (!(tractor_mpg > 0)) throw new Error('Tractor MPG must be greater than 0.');
  if (weight_lbs < 0 || loaded_miles < 0 || empty_miles < 0) {
    throw new Error('Weight and distances must be non-negative.');
  }
  if (rate_per_lb_mile < 0 || driver_cpm < 0 || diesel_price < 0) {
    throw new Error('Economic rates must be non-negative.');
  }
  const total_actual_miles = loaded_miles + empty_miles;
  const revenue_usd =
    revenue_override_usd !== null && revenue_override_usd !== undefined
      ? revenue_override_usd
      : weight_lbs * loaded_miles * rate_per_lb_mile;
  const driver_cost_usd = total_actual_miles * driver_cpm;
  const bonusPct = Math.max(0, Number(trailer_fuel_bonus_pct) || 0);
  const effectiveMpg = tractor_mpg * (1 + bonusPct);
  const fuel_cost_usd = (total_actual_miles / effectiveMpg) * diesel_price;
  const estimated_profit_usd = revenue_usd - driver_cost_usd - fuel_cost_usd;

  return {
    total_actual_miles: round2(total_actual_miles),
    revenue_usd: round2(revenue_usd),
    driver_cost_usd: round2(driver_cost_usd),
    fuel_cost_usd: round2(fuel_cost_usd),
    estimated_profit_usd: round2(estimated_profit_usd)
  };
}

export const FEDERAL_MAX_GCWR_LBS = 80000;

// Extensible registry of trailer types that cannot consolidate/multi-stop/PDP.
// Future trailer types can also opt in per order via order.dedicated_only = true.
export const DEDICATED_TRAILER_TYPES = new Set(['Tanker', 'Grain']);

export function isDedicatedOrder(order) {
  return Boolean(order && (order.dedicated_only === true || DEDICATED_TRAILER_TYPES.has(order.required_trailer_type)));
}

/**
 * Computes legal maximum cargo payload (lbs) for a trailer, optionally paired with a tractor.
 * Enforces US Interstate federal gross weight limit:
 *   tractor.curb_weight_lbs + trailer.empty_weight_lbs + cargo_lbs <= min(80,000, tractor.gcwr_lbs)
 */
export function effectiveMaxPayloadLbs(trailer, tractor = null) {
  if (!trailer) return 0;
  const skirtWt = Math.max(0, Number(trailer.skirt_weight_lbs) || 0);
  let cap = Math.max(0, (Number(trailer.max_payload_lbs) || 0) - skirtWt);
  if (tractor && tractor.curb_weight_lbs > 0 && trailer.empty_weight_lbs > 0) {
    const maxGcwr = tractor.gcwr_lbs > 0
      ? Math.min(FEDERAL_MAX_GCWR_LBS, tractor.gcwr_lbs)
      : FEDERAL_MAX_GCWR_LBS;
    const legalCargo = maxGcwr - tractor.curb_weight_lbs - (trailer.empty_weight_lbs + skirtWt);
    if (legalCargo < cap) cap = legalCargo;
  }
  return Math.max(0, cap);
}

export function canLoadOrder(trailer, order, tractor = null) {
  if (!trailer || !order) return { ok: false, reason: 'Missing trailer or order.' };
  if (trailer.status !== 'Available') {
    return { ok: false, reason: `Trailer ${trailer.unit_number} status is ${trailer.status} (must be Available).` };
  }
  if (trailer.trailer_type === 'Tanker' && trailer.tank_clean_status === 'Dirty') {
    return { ok: false, reason: `Tanker ${trailer.unit_number} is Dirty. Wash it at a certified Tank Washout terminal first.` };
  }
  if (trailer.current_terminal !== order.origin_terminal) {
    return { ok: false, reason: `Trailer ${trailer.unit_number} is at ${trailer.current_terminal}, not ${order.origin_terminal}.` };
  }
  if (trailer.trailer_type !== order.required_trailer_type) {
    return { ok: false, reason: `Trailer type ${trailer.trailer_type} incompatible with ${order.required_trailer_type}.` };
  }
  if (order.required_trailer_type === 'Tanker') {
    if (order.required_trailer_subtype && trailer.trailer_subtype !== order.required_trailer_subtype) {
      return { ok: false, reason: `Tanker subtype ${trailer.trailer_subtype || 'Unknown'} incompatible with ${order.required_trailer_subtype}.` };
    }
    if ((trailer.used_orders_count || 0) > 0) {
      return { ok: false, reason: 'Food-grade tanker cannot consolidate multiple orders.' };
    }
  }
  if (order.required_trailer_type === 'Reefer' && trailer.active_temp_mode && order.temp_mode && trailer.active_temp_mode !== order.temp_mode) {
    return { ok: false, reason: `Single-temp Reefer set to ${trailer.active_temp_mode}; cannot mix with ${order.temp_mode} order.` };
  }
  const maxPayload = effectiveMaxPayloadLbs(trailer, tractor);
  if ((trailer.used_weight_lbs || 0) + order.weight_lbs > maxPayload + 1e-6) {
    const reason =
      tractor && maxPayload < trailer.max_payload_lbs - 1e-6
        ? `Exceeds legal 80,000 lb GCWR cargo limit (${maxPayload.toLocaleString()} lbs with ${tractor.unit_number} + ${trailer.unit_number}).`
        : `Exceeds max payload (${maxPayload.toLocaleString()} lbs).`;
    return { ok: false, reason };
  }
  if (order.required_trailer_type === 'Tanker') {
    const orderGal = Number(order.volume_gal) || 0;
    const maxGal = Number(trailer.max_volume_gal) || 0;
    if (maxGal > 0 && orderGal > maxGal + 1e-6) {
      return { ok: false, reason: `Exceeds max liquid capacity (${maxGal.toLocaleString()} gal).` };
    }
    return { ok: true, reason: '' };
  }
  if ((trailer.used_volume_cuft || 0) + order.volume_cuft > trailer.max_volume_cuft + 1e-6) {
    return { ok: false, reason: `Exceeds max volume (${trailer.max_volume_cuft.toLocaleString()} cu ft).` };
  }
  if ((trailer.used_pallets || 0) + (order.pallet_count || 0) > trailer.max_pallets) {
    return { ok: false, reason: `Exceeds max pallet positions (${trailer.max_pallets}).` };
  }
  return { ok: true, reason: '' };
}

export function canTrailerFitBatch(trailer, batch, tractor = null) {
  if (trailer.status !== 'Available') return false;
  if (trailer.trailer_type === 'Tanker' && trailer.tank_clean_status === 'Dirty') return false;
  if (trailer.trailer_type !== batch.trailer_type) return false;
  if (batch.trailer_subtype && trailer.trailer_subtype !== batch.trailer_subtype) return false;
  const maxPayload = effectiveMaxPayloadLbs(trailer, tractor);
  if (batch.total_weight > maxPayload + 1e-6) return false;
  if (batch.trailer_type === 'Tanker') {
    const maxGal = Number(trailer.max_volume_gal) || 0;
    const batchGal = Number(batch.total_volume_gal) || 0;
    return maxGal <= 0 || batchGal <= maxGal + 1e-6;
  }
  if (batch.total_volume > trailer.max_volume_cuft + 1e-6) return false;
  if (batch.total_pallets > trailer.max_pallets) return false;
  return true;
}

export function assertOrdersFeasible(orders, trailers, tractors = null) {
  const capByType = new Map();
  for (const t of trailers) {
    if (t.status !== 'Available') continue;
    const prev = capByType.get(t.trailer_type);
    if (!prev || t.max_payload_lbs > prev.max_payload_lbs) {
      capByType.set(t.trailer_type, {
        max_payload_lbs: t.max_payload_lbs,
        max_volume_cuft: t.max_volume_cuft,
        max_pallets: t.max_pallets
      });
    }
  }
  for (const order of orders) {
    const cap = capByType.get(order.required_trailer_type);
    if (!cap) {
      throw new Error(`No available ${order.required_trailer_type} trailer exists anywhere in the fleet for ${order.load_id}.`);
    }
    if (
      order.weight_lbs > cap.max_payload_lbs + 1e-6 ||
      order.volume_cuft > cap.max_volume_cuft + 1e-6 ||
      (order.pallet_count || 0) > cap.max_pallets
    ) {
      throw new Error(
        `Order ${order.load_id} exceeds the maximum capacity of every available ${order.required_trailer_type} trailer ` +
        `(max ${cap.max_payload_lbs.toLocaleString()} lbs / ${cap.max_volume_cuft.toLocaleString()} cu ft / ${cap.max_pallets} plt).`
      );
    }
  }
  if (Array.isArray(tractors) && tractors.length > 0) {
    const availTractors = tractors.filter((t) => t.status === 'Available');
    const availTrailers = trailers.filter((t) => t.status === 'Available');
    if (availTractors.length > 0) {
      for (const order of orders) {
        let maxLegal = -1;
        let pairFits = false;
        for (const trl of availTrailers) {
          if (trl.trailer_type !== order.required_trailer_type) continue;
          if (order.volume_cuft > trl.max_volume_cuft + 1e-6) continue;
          if ((order.pallet_count || 0) > trl.max_pallets) continue;
          for (const trk of availTractors) {
            const eff = effectiveMaxPayloadLbs(trl, trk);
            if (eff > maxLegal) maxLegal = eff;
            if (order.weight_lbs <= eff + 1e-6) {
              pairFits = true;
              break;
            }
          }
          if (pairFits) break;
        }
        if (!pairFits && maxLegal >= 0) {
          throw new Error(
            `Order ${order.load_id} (${order.weight_lbs.toLocaleString()} lbs) exceeds the 80,000 lb federal GCWR ` +
            `legal cargo limit for every available tractor+trailer pair (max legal payload ${maxLegal.toLocaleString()} lbs).`
          );
        }
      }
    }
  }
  return capByType;
}

export function allocateOrders(orders, trailersInput) {
  const trailers = trailersInput.map((t) => ({
    ...t,
    used_weight_lbs: t.used_weight_lbs || 0,
    used_volume_cuft: t.used_volume_cuft || 0,
    used_pallets: t.used_pallets || 0
  }));

  const allocations = [];
  for (const order of orders) {
    let placed = false;
    for (const trl of trailers) {
      const sameDest = allocations.some(
        (a) => a.trailer_unit_id === trl.id && a.destination_terminal === order.destination_terminal
      );
      if (!sameDest) continue;
      if (!canLoadOrder(trl, order).ok) continue;

      trl.used_weight_lbs += order.weight_lbs;
      trl.used_volume_cuft += order.volume_cuft;
      trl.used_pallets += order.pallet_count || 0;
      allocations.push({
        order_id: order.id,
        load_id: order.load_id,
        trailer_unit_id: trl.id,
        trailer_unit_number: trl.unit_number,
        origin_terminal: order.origin_terminal,
        destination_terminal: order.destination_terminal,
        weight_lbs: order.weight_lbs,
        volume_cuft: order.volume_cuft,
        pallet_count: order.pallet_count || 0
      });
      placed = true;
      break;
    }

    if (!placed) {
      for (const trl of trailers) {
        if (trl.used_weight_lbs > 1e-6) continue;
        if (!canLoadOrder(trl, order).ok) continue;

        trl.used_weight_lbs += order.weight_lbs;
        trl.used_volume_cuft += order.volume_cuft;
        trl.used_pallets += order.pallet_count || 0;
        allocations.push({
          order_id: order.id,
          load_id: order.load_id,
          trailer_unit_id: trl.id,
          trailer_unit_number: trl.unit_number,
          origin_terminal: order.origin_terminal,
          destination_terminal: order.destination_terminal,
          weight_lbs: order.weight_lbs,
          volume_cuft: order.volume_cuft,
          pallet_count: order.pallet_count || 0
        });
        placed = true;
        break;
      }
    }

    if (!placed) {
      throw new Error(
        `No compatible available trailer at ${order.origin_terminal} with sufficient capacity ` +
        `for ${order.load_id} (${order.weight_lbs} lbs, ${order.volume_cuft} cu ft, ${order.pallet_count || 0} pallets, ${order.required_trailer_type}).`
      );
    }
  }
  return { allocations, trailers };
}

export function orderRevenue(order, distanceLookup, rate) {
  if (typeof order.revenue_usd === 'number' && !Number.isNaN(order.revenue_usd)) {
    return order.revenue_usd;
  }
  const directMiles = distanceLookup(order.origin_terminal, order.destination_terminal).distance_miles;
  return order.weight_lbs * directMiles * rate;
}


export const DEFAULT_AVG_SPEED_MPH = 45;

export function resolveLegDriveMinutes(origin, dest, miles, settings = {}) {
  const m = Math.max(0, Number(miles) || 0);
  if (m <= 0) return 0;
  const liveMap = settings?.live_travel_minutes_map;
  if (liveMap && origin && dest) {
    const key = `${origin}->${dest}`;
    const liveMin = Number(liveMap[key]);
    if (Number.isFinite(liveMin) && liveMin > 0) {
      return Math.round(liveMin);
    }
  }
  const avgSpeedMph = Number(settings?.avg_speed_mph) > 0 ? Number(settings.avg_speed_mph) : DEFAULT_AVG_SPEED_MPH;
  return Math.round((m / avgSpeedMph) * 60);
}
export const DEFAULT_DAY_CAB_MAX_MILES = 300;
export const DEFAULT_DAY_CAB_HARD_MAX_MILES = 450;
export const DEFAULT_DAY_CAB_RETURN_HOME_THRESHOLD_MI = 150;
export const DEFAULT_DAY_CAB_HOTEL_FEE_USD = 150;
export const DEFAULT_DAY_CAB_SHORT_RECOVERY_MILES = 100;
export const DEFAULT_DAY_CAB_SHORT_RECOVERY_RATE_USD_PER_MI = 2.0;

/**
 * Manual Repositioning Day Cab driver recovery / hotel fee:
 * - Sleeper or closed loop (returnDistanceMiles <= 0): $0
 * - Day Cab ending away <= shortRecoveryMiles: min(dist * ratePerMile, hotelFeeUsd)
 * - Day Cab ending away > shortRecoveryMiles: flat hotelFeeUsd
 */
export function calcManualRepositionRecoveryCost(
  tractor,
  returnDistanceMiles,
  shortRecoveryMiles = DEFAULT_DAY_CAB_SHORT_RECOVERY_MILES,
  ratePerMile = DEFAULT_DAY_CAB_SHORT_RECOVERY_RATE_USD_PER_MI,
  hotelFeeUsd = DEFAULT_DAY_CAB_HOTEL_FEE_USD
) {
  if (!tractor || tractor.cab_type !== 'Day Cab') return { cost_usd: 0, type: 'none' };
  const dist = Number(returnDistanceMiles) || 0;
  if (dist <= 0) return { cost_usd: 0, type: 'none' };
  const hotel = Math.max(0, Number(hotelFeeUsd) || 0);
  const threshold = Math.max(0, Number(shortRecoveryMiles) || 0);
  const rate = Math.max(0, Number(ratePerMile) || 0);
  if (dist <= threshold) {
    const raw = round2(dist * rate);
    return { cost_usd: Math.min(raw, hotel), type: 'recovery' };
  }
  return { cost_usd: hotel, type: 'hotel' };
}

export function calcDayCabHotelFee(
  tractor,
  totalMiles,
  softMaxMiles = DEFAULT_DAY_CAB_MAX_MILES,
  hardMaxMiles = DEFAULT_DAY_CAB_HARD_MAX_MILES,
  hotelFeeUsd = DEFAULT_DAY_CAB_HOTEL_FEE_USD
) {
  if (!tractor || tractor.cab_type !== 'Day Cab') return 0;
  if (totalMiles > softMaxMiles + 1e-6 && totalMiles <= hardMaxMiles + 1e-6) {
    return Math.max(0, round2(hotelFeeUsd));
  }
  return 0;
}
export const DEFAULT_LATE_PENALTY_USD = 300;
export const DEFAULT_BASE_DOCK_MINUTES = 15;
export const DEFAULT_MINUTES_PER_PALLET = 2;
export const DEFAULT_DROP_HOOK_MINUTES = 15;
export const DEFAULT_LIQUID_PUMP_RATE_GPM = 100;
export const DEFAULT_TANKER_RATE_PER_LB_MILE = 0.000155;

export function readNonNegativeSetting(settings, key, fallback) {
  if (settings && settings[key] != null && settings[key] !== '') {
    const val = Number(settings[key]);
    if (Number.isFinite(val)) return Math.max(0, val);
  }
  return fallback;
}

export function calcDockMinutes(pallets, baseDockMin = DEFAULT_BASE_DOCK_MINUTES, minPerPallet = DEFAULT_MINUTES_PER_PALLET) {
  const plt = Math.max(0, Number(pallets) || 0);
  if (plt <= 0) return 0;
  return Math.max(0, Math.round(baseDockMin)) + Math.round(plt * Math.max(0, minPerPallet));
}

export function findPhysicallyInfeasibleOrders(orders, distanceLookup, settings = {}) {
  const avgSpeedMph = Number(settings?.avg_speed_mph) > 0 ? Number(settings.avg_speed_mph) : DEFAULT_AVG_SPEED_MPH;
  const baseDockMin = readNonNegativeSetting(settings, 'base_dock_minutes', DEFAULT_BASE_DOCK_MINUTES);
  const minPerPallet = readNonNegativeSetting(settings, 'minutes_per_pallet', DEFAULT_MINUTES_PER_PALLET);
  const rejects = [];
  for (const ord of orders || []) {
    const dueInHours = Number(ord.due_in_hours) > 0 ? Number(ord.due_in_hours) : 24;
    const deadlineMin = Math.round(dueInHours * 60);
    const rawDist = distanceLookup(ord.origin_terminal, ord.destination_terminal);
    const directMiles = Number(typeof rawDist === 'object' && rawDist !== null ? rawDist.distance_miles : rawDist) || 0;
    const driveMin = Math.round((directMiles / avgSpeedMph) * 60);
    const loadMin = calcDockMinutes(ord.pallet_count ?? ord.pallets, baseDockMin, minPerPallet);
    const unloadMin = calcDockMinutes(ord.pallet_count ?? ord.pallets, baseDockMin, minPerPallet);
    const minPhysicalMin = loadMin + driveMin + unloadMin;
    if (deadlineMin < minPhysicalMin) {
      rejects.push({
        order_id: ord.id,
        load_id: ord.load_id,
        origin_terminal: ord.origin_terminal,
        destination_terminal: ord.destination_terminal,
        distance_mi: round2(directMiles),
        deadline_min: deadlineMin,
        load_min: loadMin,
        drive_min: driveMin,
        unload_min: unloadMin,
        min_physical_min: minPhysicalMin,
        shortfall_min: minPhysicalMin - deadlineMin
      });
    }
  }
  return rejects;
}

export function isDayCabRangeOk(tractor, totalMiles, dayCabMaxMiles = DEFAULT_DAY_CAB_MAX_MILES) {
  if (!tractor || tractor.cab_type !== 'Day Cab') return true;
  return totalMiles <= dayCabMaxMiles + 1e-6;
}

export function formatMinutes(totalMin) {
  const num = Math.round(Number(totalMin) || 0);
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Compares two annotated dispatch plans (V3.0.0 economic-first ranking):
 * 1. Highest estimated net profit (already net of fixed late penalty, hotel fee, and return-home Bobtail cost)
 * 2. Fewest late orders (tie-breaker)
 * 3. Fewest total late minutes (tie-breaker)
 * 4. Fewest Day Cab Bobtail return-home miles (tie-breaker)
 */

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Builds a chronological per-terminal stop/wait timeline for a tractor schedule.
 * Connects driving legs seamlessly: origin pre-departure wait/load, intermediate stops
 * (unload + optional wait + next load/hook), and final destination unload.
 */
