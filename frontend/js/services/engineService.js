/**
 * Pure JavaScript dispatch engine — Trucking Simulator V2.0.0 (Time-Aware Scheduling + 80,000 lbs Federal GCWR):
 * 1. Explicit per-move leg reporting: Bobtail (tractor only), Empty (tractor + empty trailer),
 *    and Loaded (carrying cargo with exact Pick/Drop order lists).
 * 2. Same-origin Multi-Stop LTL consolidation (compares split runs vs. multi-stop routes).
 * 3. Mid-route Pickup & Delivery (PDP): supports picking up additional orders along a route
 *    while partially loaded, OR unloading at a terminal to free capacity before loading a new
 *    order at the same stop. Enforces per-leg real-time weight, volume, and pallet limits.
 * 4. Trailer Reuse (`Reserved`) & Empty Repositioning (`Empty`) compared automatically.
 * 5. Evaluates all feasible candidate strategies and selects the highest Estimated Profit.
 *    Multi-order heuristic plans are labeled `Feasible` / `Best Found` (never claimed globally optimal).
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

function canTrailerFitBatch(trailer, batch, tractor = null) {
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

function assertOrdersFeasible(orders, trailers, tractors = null) {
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

function orderRevenue(order, distanceLookup, rate) {
  if (typeof order.revenue_usd === 'number' && !Number.isNaN(order.revenue_usd)) {
    return order.revenue_usd;
  }
  const directMiles = distanceLookup(order.origin_terminal, order.destination_terminal).distance_miles;
  return order.weight_lbs * directMiles * rate;
}

function buildBatches(orders, trailers, allowMultiStop, tractors = null) {
  const capByType = assertOrdersFeasible(orders, trailers, tractors);
  if (Array.isArray(tractors)) {
    const availTractors = tractors.filter((t) => t.status === 'Available');
    const availTrailers = trailers.filter((t) => t.status === 'Available');
    for (const [tType, cap] of capByType.entries()) {
      let bestEff = 0;
      for (const trl of availTrailers) {
        if (trl.trailer_type !== tType) continue;
        for (const trk of availTractors) {
          const eff = effectiveMaxPayloadLbs(trl, trk);
          if (eff > bestEff) bestEff = eff;
        }
      }
      if (bestEff > 0 && bestEff < cap.max_payload_lbs) {
        cap.max_payload_lbs = bestEff;
      }
    }
  }
  const batches = [];
  for (const order of orders) {
    const cap = capByType.get(order.required_trailer_type);
    let placed = false;
    for (const b of batches) {
      if (isDedicatedOrder(order) || b.dedicated_only) continue;
      if (b.origin_terminal !== order.origin_terminal) continue;
      if (b.trailer_type !== order.required_trailer_type) continue;
      if (order.required_trailer_type === 'Reefer' && b.temp_mode !== (order.temp_mode || 'Chilled')) continue;
      if (!allowMultiStop && b.destinations[0] !== order.destination_terminal) continue;
      if (b.total_weight + order.weight_lbs > cap.max_payload_lbs + 1e-6) continue;
      if (b.total_volume + order.volume_cuft > cap.max_volume_cuft + 1e-6) continue;
      if (b.total_pallets + (order.pallet_count || 0) > cap.max_pallets) continue;

      b.orders.push(order);
      b.total_weight += order.weight_lbs;
      b.total_volume += order.volume_cuft;
      b.total_pallets += order.pallet_count || 0;
      if (!b.destinations.includes(order.destination_terminal)) {
        b.destinations.push(order.destination_terminal);
      }
      placed = true;
      break;
    }

    if (!placed) {
      batches.push({
        origin_terminal: order.origin_terminal,
        trailer_type: order.required_trailer_type,
        trailer_subtype: order.required_trailer_subtype || null,
        temp_mode: order.required_trailer_type === 'Reefer' ? (order.temp_mode || 'Chilled') : null,
        dedicated_only: isDedicatedOrder(order),
        orders: [order],
        destinations: [order.destination_terminal],
        total_weight: order.weight_lbs,
        total_volume: order.volume_cuft || 0,
        total_volume_gal: Number(order.volume_gal) || 0,
        total_pallets: order.pallet_count || 0
      });
    }
  }
  return batches;
}

function getStopPermutations(origin, destinations, distanceLookup) {
  if (destinations.length <= 1) return [destinations.slice()];
  if (destinations.length <= 4) {
    const results = [];
    const permute = (arr, m = []) => {
      if (arr.length === 0) results.push(m);
      else {
        for (let i = 0; i < arr.length; i++) {
          const curr = arr.slice();
          const next = curr.splice(i, 1);
          permute(curr, m.concat(next));
        }
      }
    };
    permute(destinations);
    return results;
  }
  const remaining = new Set(destinations);
  const seq = [];
  let cur = origin;
  while (remaining.size > 0) {
    let bestStop = null;
    let bestDist = Infinity;
    for (const s of remaining) {
      const d = distanceLookup(cur, s).distance_miles;
      if (d < bestDist) {
        bestDist = d;
        bestStop = s;
      }
    }
    seq.push(bestStop);
    remaining.delete(bestStop);
    cur = bestStop;
  }
  return [seq];
}

function chooseBestStopOrder(batch, distanceLookup) {
  const perms = getStopPermutations(batch.origin_terminal, batch.destinations, distanceLookup);
  let bestPerm = perms[0];
  let bestMiles = Infinity;
  for (const perm of perms) {
    let cur = batch.origin_terminal;
    let miles = 0;
    for (const stop of perm) {
      miles += distanceLookup(cur, stop).distance_miles;
      cur = stop;
    }
    if (miles < bestMiles) {
      bestMiles = miles;
      bestPerm = perm;
    }
  }
  return bestPerm;
}

function simulateBatchSequence({
  batches,
  tractorsInput,
  trailersInput,
  distanceLookup,
  settings,
  algorithmLabel,
  preferTime = false,
  forcedAssignments = null
}) {
  const tractors = tractorsInput.map((t) => ({
    ...t,
    _time_min: Math.max(0, Math.round(Number(t.available_at_min) || 0)),
    _total_miles: 0
  }));
  const trailers = trailersInput.map((t) => ({
    ...t,
    reserved_from_loads: [],
    _time_min: 0
  }));

  if (tractors.filter((t) => t.status === 'Available').length === 0) {
    throw new Error('No available tractor in the fleet to run dispatch.');
  }

  const rate = settings.default_rate_per_lb_mile;
  const driver_cpm = settings.driver_cpm_usd;
  const diesel_price = settings.diesel_price_usd_per_gal;
  const avgSpeedMph = Number(settings?.avg_speed_mph) > 0 ? Number(settings.avg_speed_mph) : DEFAULT_AVG_SPEED_MPH;
  const serviceMinPerLeg = Math.max(0, Math.round(Number(settings?.default_service_minutes) || 0));
  const dayCabMaxMiles = Number(settings?.day_cab_hard_max_miles) > 0 ? Number(settings.day_cab_hard_max_miles) : DEFAULT_DAY_CAB_HARD_MAX_MILES;

  const allocations = [];
  const trips = [];
  let seq = 1;
  let total_revenue_usd = 0;
  let total_driver_cost_usd = 0;
  let total_fuel_cost_usd = 0;
  let total_estimated_profit_usd = 0;
  const usedTankerIds = new Set();

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const batch = batches[bIdx];
    const forced = Array.isArray(forcedAssignments) ? forcedAssignments[bIdx] : null;
    const compatibleTrailers = trailers.filter((t) => canTrailerFitBatch(t, batch) && !(t.trailer_type === 'Tanker' && usedTankerIds.has(t.id)));
    if (compatibleTrailers.length === 0) {
      throw new Error(
        `No available ${batch.trailer_type} trailer has sufficient capacity for batch at ${batch.origin_terminal}.`
      );
    }

    const previewStops = chooseBestStopOrder(batch, distanceLookup);
    let batchLoadedMiles = 0;
    let pCur = batch.origin_terminal;
    for (const pStop of previewStops) {
      batchLoadedMiles += distanceLookup(pCur, pStop).distance_miles;
      pCur = pStop;
    }

    let bestPair = null;
    for (const trl of compatibleTrailers) {
      if (forced && forced.trailer_id != null && trl.id !== forced.trailer_id) continue;
      for (const trk of tractors) {
        if (trk.status !== 'Available') continue;
        if (forced && forced.tractor_id != null && trk.id !== forced.tractor_id) continue;
        if (!canTrailerFitBatch(trl, batch, trk)) continue;
        const bobtailInfo = distanceLookup(trk.current_terminal, trl.current_terminal);
        const emptyInfo = distanceLookup(trl.current_terminal, batch.origin_terminal);
        const score = bobtailInfo.distance_miles + emptyInfo.distance_miles;
        if (!isDayCabRangeOk(trk, trk._total_miles + score + batchLoadedMiles, dayCabMaxMiles)) continue;
        const hasBobtail = bobtailInfo.distance_miles > 0 && trk.current_terminal !== trl.current_terminal;
        const bobtailMin = hasBobtail ? Math.round((bobtailInfo.distance_miles / avgSpeedMph) * 60) + serviceMinPerLeg : 0;
        const emptyStart = Math.max(trk._time_min + bobtailMin, trl._time_min);
        const hasEmpty = emptyInfo.distance_miles > 0 && trl.current_terminal !== batch.origin_terminal;
        const emptyMin = hasEmpty ? Math.round((emptyInfo.distance_miles / avgSpeedMph) * 60) + serviceMinPerLeg : 0;
        const arrivalMin = emptyStart + emptyMin;

        const isBetter = !bestPair || (
          preferTime
            ? (arrivalMin < bestPair.arrivalMin ||
               (arrivalMin === bestPair.arrivalMin && score < bestPair.score - 1e-6) ||
               (arrivalMin === bestPair.arrivalMin && Math.abs(score - bestPair.score) < 1e-6 &&
                emptyInfo.distance_miles < bestPair.emptyInfo.distance_miles))
            : (score < bestPair.score - 1e-6 ||
               (Math.abs(score - bestPair.score) < 1e-6 &&
                emptyInfo.distance_miles < bestPair.emptyInfo.distance_miles))
        );
        if (isBetter) {
          bestPair = { trk, trl, bobtailInfo, emptyInfo, score, arrivalMin };
        }
      }
    }

    if (!bestPair) {
      throw new Error(`No feasible (tractor, trailer) pair for batch starting at ${batch.origin_terminal} (Day Cab limit: ${dayCabMaxMiles} mi; a Sleeper tractor may be required).`);
    }

    const { trk, trl, bobtailInfo, emptyInfo } = bestPair;
    if (trl.trailer_type === 'Tanker') usedTankerIds.add(trl.id);
    const wasReserved =
      trl.current_terminal === batch.origin_terminal &&
      trl.reserved_from_loads &&
      trl.reserved_from_loads.length > 0;
    const reservedNote = wasReserved
      ? `Reserved after ${trl.reserved_from_loads.join(', ')}`
      : null;

    if (bobtailInfo.distance_miles > 0 && trk.current_terminal !== trl.current_terminal) {
      const econ = calculateTripCost({
        weight_lbs: 0, loaded_miles: 0, empty_miles: bobtailInfo.distance_miles,
        rate_per_lb_mile: rate, driver_cpm, diesel_price, tractor_mpg: trk.mpg
      });
      trips.push({
        sequence_no: seq++, is_empty_reposition: true, leg_type: 'Bobtail',
        tractor_unit_id: trk.id, tractor_unit_number: trk.unit_number, tractor_origin: trk.current_terminal,
        trailer_unit_id: null, trailer_unit_number: null,
        origin_terminal: trk.current_terminal, destination_terminal: trl.current_terminal,
        empty_miles: round2(bobtailInfo.distance_miles), loaded_miles: 0,
        distance_source: bobtailInfo.source_type || 'preloaded_matrix',
        weight_lbs: 0, volume_cuft: 0, pallet_count: 0, order_ids: [], pickup_ids: [],
        snapshot: { rate_used: rate, driver_cpm_used: driver_cpm, diesel_price_used: diesel_price, mpg_used: trk.mpg },
        economics: econ
      });
      total_revenue_usd += econ.revenue_usd;
      total_driver_cost_usd += econ.driver_cost_usd;
      total_fuel_cost_usd += econ.fuel_cost_usd;
      total_estimated_profit_usd += econ.estimated_profit_usd;
      trk._time_min += Math.round((bobtailInfo.distance_miles / avgSpeedMph) * 60) + serviceMinPerLeg;
      trk._total_miles += bobtailInfo.distance_miles;
      trk.current_terminal = trl.current_terminal;
    }

    if (emptyInfo.distance_miles > 0 && trl.current_terminal !== batch.origin_terminal) {
      const econ = calculateTripCost({
        weight_lbs: 0, loaded_miles: 0, empty_miles: emptyInfo.distance_miles,
        rate_per_lb_mile: rate, driver_cpm, diesel_price, tractor_mpg: trk.mpg,
        trailer_fuel_bonus_pct: trl.has_side_skirt ? (trl.skirt_fuel_bonus_pct || 0) : 0
      });
      trips.push({
        sequence_no: seq++, is_empty_reposition: true, leg_type: 'Empty',
        tractor_unit_id: trk.id, tractor_unit_number: trk.unit_number, tractor_origin: trk.current_terminal,
        trailer_unit_id: trl.id, trailer_unit_number: trl.unit_number,
        origin_terminal: trl.current_terminal, destination_terminal: batch.origin_terminal,
        empty_miles: round2(emptyInfo.distance_miles), loaded_miles: 0,
        distance_source: emptyInfo.source_type || 'preloaded_matrix',
        weight_lbs: 0, volume_cuft: 0, pallet_count: 0, order_ids: [], pickup_ids: [],
        snapshot: { rate_used: rate, driver_cpm_used: driver_cpm, diesel_price_used: diesel_price, mpg_used: trk.mpg },
        economics: econ
      });
      total_revenue_usd += econ.revenue_usd;
      total_driver_cost_usd += econ.driver_cost_usd;
      total_fuel_cost_usd += econ.fuel_cost_usd;
      total_estimated_profit_usd += econ.estimated_profit_usd;
      const empEnd = Math.max(trk._time_min, trl._time_min) + Math.round((emptyInfo.distance_miles / avgSpeedMph) * 60) + serviceMinPerLeg;
      trk._time_min = empEnd;
      trl._time_min = empEnd;
      trk._total_miles += emptyInfo.distance_miles;
      trk.current_terminal = batch.origin_terminal;
      trl.current_terminal = batch.origin_terminal;
    }

    for (const o of batch.orders) {
      allocations.push({
        order_id: o.id, load_id: o.load_id,
        trailer_unit_id: trl.id, trailer_unit_number: trl.unit_number,
        origin_terminal: o.origin_terminal, destination_terminal: o.destination_terminal,
        weight_lbs: o.weight_lbs, volume_cuft: o.volume_cuft, pallet_count: o.pallet_count || 0,
        reservation_note: reservedNote,
        is_multi_stop: batch.destinations.length > 1,
        is_pdp: false
      });
    }

    const stopOrder = chooseBestStopOrder(batch, distanceLookup);
    let remainingOrders = batch.orders.slice();
    let cur = batch.origin_terminal;

    for (const stop of stopOrder) {
      const legDistInfo = distanceLookup(cur, stop);
      const legMiles = legDistInfo.distance_miles;
      const carriedWeight = remainingOrders.reduce((s, o) => s + o.weight_lbs, 0);
      const carriedVolume = remainingOrders.reduce((s, o) => s + o.volume_cuft, 0);
      const carriedPallets = remainingOrders.reduce((s, o) => s + (o.pallet_count || 0), 0);
      const dropping = remainingOrders.filter((o) => o.destination_terminal === stop);
      const legRevenue = dropping.reduce((sum, o) => sum + orderRevenue(o, distanceLookup, rate), 0);

      const econ = calculateTripCost({
        weight_lbs: carriedWeight, loaded_miles: legMiles, empty_miles: 0,
        rate_per_lb_mile: rate, driver_cpm, diesel_price, tractor_mpg: trk.mpg,
        trailer_fuel_bonus_pct: trl.has_side_skirt ? (trl.skirt_fuel_bonus_pct || 0) : 0,
        revenue_override_usd: legRevenue
      });

      trips.push({
        sequence_no: seq++, is_empty_reposition: false, leg_type: 'Loaded',
        is_multi_stop: stopOrder.length > 1,
        tractor_unit_id: trk.id, tractor_unit_number: trk.unit_number, tractor_origin: cur,
        trailer_unit_id: trl.id, trailer_unit_number: trl.unit_number,
        reefer_fuel_burn_gph: trl.reefer_fuel_burn_gph ?? null,
        origin_terminal: cur, destination_terminal: stop,
        empty_miles: 0, loaded_miles: round2(legMiles),
        distance_source: legDistInfo.source_type || 'preloaded_matrix',
        weight_lbs: carriedWeight, volume_cuft: carriedVolume, pallet_count: carriedPallets,
        order_ids: dropping.map((o) => o.load_id),
        pickup_ids: cur === batch.origin_terminal ? batch.orders.map((o) => o.load_id) : [],
        snapshot: { rate_used: rate, driver_cpm_used: driver_cpm, diesel_price_used: diesel_price, mpg_used: trk.mpg },
        economics: econ
      });

      total_revenue_usd += econ.revenue_usd;
      total_driver_cost_usd += econ.driver_cost_usd;
      total_fuel_cost_usd += econ.fuel_cost_usd;
      total_estimated_profit_usd += econ.estimated_profit_usd;
      const loadEnd = Math.max(trk._time_min, trl._time_min) + Math.round((legDistInfo.distance_miles / avgSpeedMph) * 60) + serviceMinPerLeg;
      trk._time_min = loadEnd;
      trl._time_min = loadEnd;
      trk._total_miles += legDistInfo.distance_miles;

      remainingOrders = remainingOrders.filter((o) => o.destination_terminal !== stop);
      cur = stop;
    }

    trk.current_terminal = cur;
    trl.current_terminal = cur;
    trl.reserved_from_loads = batch.orders.map((o) => o.load_id);
  }

  return {
    solver_status: 'Feasible',
    algorithm_name: algorithmLabel,
    allocations,
    trips,
    total_revenue_usd: round2(total_revenue_usd),
    total_driver_cost_usd: round2(total_driver_cost_usd),
    total_fuel_cost_usd: round2(total_fuel_cost_usd),
    total_estimated_profit_usd: round2(total_estimated_profit_usd)
  };
}

/**
 * Validates a sequence of PDP stops `{ terminal, pickups: [], drops: [] }` for a trailer.
 * At each stop: UNLOADS drops FIRST (freeing space), THEN LOADS pickups, checking real-time
 * weight, volume, and pallet limits on every leg.
 */
function checkPdpRouteFeasible(stops, trailer, tractor = null) {
  const maxPayload = effectiveMaxPayloadLbs(trailer, tractor);
  let w = 0;
  let v = 0;
  let p = 0;
  for (const s of stops) {
    for (const o of s.drops) {
      w -= o.weight_lbs;
      v -= o.volume_cuft;
      p -= o.pallet_count || 0;
    }
    if (w < -1e-6 || v < -1e-6 || p < 0) return false;
    for (const o of s.pickups) {
      w += o.weight_lbs;
      v += o.volume_cuft;
      p += o.pallet_count || 0;
    }
    if (w > maxPayload + 1e-6) return false;
    if (v > trailer.max_volume_cuft + 1e-6) return false;
    if (p > trailer.max_pallets) return false;
  }
  return true;
}

function cloneStops(stops) {
  return stops.map((s) => ({
    terminal: s.terminal,
    pickups: s.pickups.slice(),
    drops: s.drops.slice()
  }));
}

function normalizeStops(stops) {
  const merged = [];
  for (const s of stops) {
    if (s.pickups.length === 0 && s.drops.length === 0) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.terminal === s.terminal) {
      prev.drops.push(...s.drops);
      prev.pickups.push(...s.pickups);
    } else {
      merged.push({
        terminal: s.terminal,
        pickups: s.pickups.slice(),
        drops: s.drops.slice()
      });
    }
  }
  return merged;
}

function pdpRouteTotalMiles(stops, distanceLookup) {
  let total = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    total += distanceLookup(stops[i].terminal, stops[i + 1].terminal).distance_miles;
  }
  return total;
}

function tryInsertOrderIntoStops(baseStops, order, trailer, distanceLookup, tractor = null) {
  const n = baseStops.length;
  let bestStops = null;
  let bestMiles = Infinity;
  let bestEffMiles = Infinity;
  const trlHome = trailer?.current_terminal || null;
  const isBetter = (miles, stops) => {
    const emptyMi = (trlHome && stops[0]?.terminal && stops[0].terminal !== trlHome)
      ? distanceLookup(trlHome, stops[0].terminal).distance_miles
      : 0;
    const effMiles = miles + emptyMi;
    if (!bestStops) return { better: true, effMiles };
    if (effMiles < bestEffMiles - 1e-3) return { better: true, effMiles };
    if (Math.abs(effMiles - bestEffMiles) <= 1e-3) {
      const startsAtHome = trlHome && stops[0]?.terminal === trlHome ? 1 : 0;
      const bestStartsAtHome = trlHome && bestStops[0]?.terminal === trlHome ? 1 : 0;
      if (startsAtHome !== bestStartsAtHome) return { better: startsAtHome > bestStartsAtHome, effMiles };
      if (stops.length < bestStops.length) return { better: true, effMiles };
    }
    return { better: false, effMiles };
  };

  // Try inserting pickup as a new stop slot (0..n) OR merging into an existing stop with same terminal
  const pickupPositions = [];
  for (let i = 0; i <= n; i++) pickupPositions.push({ kind: 'new', idx: i });
  for (let i = 0; i < n; i++) {
    if (baseStops[i].terminal === order.origin_terminal) {
      pickupPositions.push({ kind: 'merge', idx: i });
    }
  }

  for (const pp of pickupPositions) {
    const withP = cloneStops(baseStops);
    let pIdx;
    if (pp.kind === 'merge') {
      withP[pp.idx].pickups.push(order);
      pIdx = pp.idx;
    } else {
      withP.splice(pp.idx, 0, { terminal: order.origin_terminal, pickups: [order], drops: [] });
      pIdx = pp.idx;
    }

    const m = withP.length;
    // Dropoff must strictly follow pickup (either merged at a later stop with same terminal or new stop after pIdx)
    for (let dIdx = pIdx + 1; dIdx <= m; dIdx++) {
      const candNew = cloneStops(withP);
      candNew.splice(dIdx, 0, { terminal: order.destination_terminal, pickups: [], drops: [order] });
      const normNew = normalizeStops(candNew);
      if (checkPdpRouteFeasible(normNew, trailer, tractor)) {
        const miles = pdpRouteTotalMiles(normNew, distanceLookup);
        const chk = isBetter(miles, normNew);
        if (chk.better) {
          bestMiles = miles;
          bestEffMiles = chk.effMiles;
          bestStops = normNew;
        }
      }
    }
    for (let dIdx = pIdx + 1; dIdx < m; dIdx++) {
      if (withP[dIdx].terminal !== order.destination_terminal) continue;
      const candMerge = cloneStops(withP);
      candMerge[dIdx].drops.push(order);
      const normMerge = normalizeStops(candMerge);
      if (checkPdpRouteFeasible(normMerge, trailer, tractor)) {
        const miles = pdpRouteTotalMiles(normMerge, distanceLookup);
        const chk = isBetter(miles, normMerge);
        if (chk.better) {
          bestMiles = miles;
          bestEffMiles = chk.effMiles;
          bestStops = normMerge;
        }
      }
    }
  }

  return bestStops ? { stops: bestStops, miles: bestMiles } : null;
}

/**
 * Builds a single-or-multi-trailer Pickup & Delivery (PDP) plan supporting:
 * - en-route pickups while partially loaded (`LA -> FRS (pickup) -> SF -> SAC`)
 * - unload-then-load at the same terminal (`LA -> FRS (drop A, pickup C) -> SF`)
 * - exact per-leg real-time weight, volume, and pallet checks
 */
function buildPdpCandidate({ orders, tractorsInput, trailersInput, distanceLookup, settings }) {
  assertOrdersFeasible(orders, trailersInput, tractorsInput);
  const tractors = tractorsInput.map((t) => ({ ...t }));
  const trailers = trailersInput.map((t) => ({ ...t }));
  if (tractors.filter((t) => t.status === 'Available').length === 0) {
    throw new Error('No available tractor in the fleet.');
  }

  const rate = settings.default_rate_per_lb_mile;
  const driver_cpm = settings.driver_cpm_usd;
  const diesel_price = settings.diesel_price_usd_per_gal;

  // Build route chains using greedy insertion with joint (tractor, trailer) selection
  const activeRoutes = []; // { tractor, trailer, stops, orders }
  const usedTrailerIds = new Set();
  const usedTractorIds = new Set();

  for (const order of orders) {
    let bestInsertion = null;

    // 1. Try inserting into any already-active compatible non-dedicated trailer route
    if (!isDedicatedOrder(order)) for (const r of activeRoutes) {
      if (r.orders.some((ro) => isDedicatedOrder(ro))) continue;
      if (r.trailer.trailer_type !== order.required_trailer_type) continue;
      if (order.required_trailer_type === 'Reefer' && r.orders.some((ro) => (ro.temp_mode || 'Chilled') !== (order.temp_mode || 'Chilled'))) continue;
      if (order.required_trailer_subtype && r.trailer.trailer_subtype !== order.required_trailer_subtype) continue;
      const curMiles = pdpRouteTotalMiles(r.stops, distanceLookup);
      const res = tryInsertOrderIntoStops(r.stops, order, r.trailer, distanceLookup, r.tractor);
      if (!res) continue;
      const deltaMiles = res.miles - curMiles;
      if (!bestInsertion || deltaMiles < bestInsertion.deltaMiles) {
        bestInsertion = { route: r, stops: res.stops, deltaMiles };
      }
    }

    // 2. Compare against opening a new route using joint (tractor, trailer) selection
    //    (Bobtail tractor->trailer + Empty trailer->origin + Loaded origin->destination)
    const freeTrailers = trailers.filter(
      (t) =>
        t.status === 'Available' &&
        !usedTrailerIds.has(t.id) &&
        !(t.trailer_type === 'Tanker' && t.tank_clean_status === 'Dirty') &&
        t.trailer_type === order.required_trailer_type &&
        order.weight_lbs <= t.max_payload_lbs + 1e-6 &&
        order.volume_cuft <= t.max_volume_cuft + 1e-6 &&
        (order.pallet_count || 0) <= t.max_pallets
    );
    const availableTractors = tractors.filter((t) => t.status === 'Available');
    const idleTractors = availableTractors.filter((t) => !usedTractorIds.has(t.id));
    const candidateTractors = idleTractors.length > 0 ? idleTractors : availableTractors;

    let bestNewPair = null;
    if (freeTrailers.length > 0) {
      for (const ft of freeTrailers) {
        const emptyCost = distanceLookup(ft.current_terminal, order.origin_terminal).distance_miles;
        const loadedCost = distanceLookup(order.origin_terminal, order.destination_terminal).distance_miles;
        for (const trk of candidateTractors) {
          if (order.weight_lbs > effectiveMaxPayloadLbs(ft, trk) + 1e-6) continue;
          const bobtailCost = distanceLookup(trk.current_terminal, ft.current_terminal).distance_miles;
          const total = bobtailCost + emptyCost + loadedCost;
          if (!bestNewPair || total < bestNewPair.total) {
            bestNewPair = { tractor: trk, trailer: ft, total };
          }
        }
      }
    }

    // Choose insertion whenever it exists AND saves miles compared to dispatching the best (tractor, trailer) pair
    if (bestInsertion && (!bestNewPair || bestInsertion.deltaMiles <= bestNewPair.total + 1e-6)) {
      bestInsertion.route.stops = bestInsertion.stops;
      bestInsertion.route.orders.push(order);
    } else if (bestNewPair) {
      const trl = bestNewPair.trailer;
      usedTrailerIds.add(trl.id);
      usedTractorIds.add(bestNewPair.tractor.id);
      activeRoutes.push({
        tractor: bestNewPair.tractor,
        trailer: trl,
        orders: [order],
        stops: [
          { terminal: order.origin_terminal, pickups: [order], drops: [] },
          { terminal: order.destination_terminal, pickups: [], drops: [order] }
        ]
      });
    } else if (bestInsertion) {
      bestInsertion.route.stops = bestInsertion.stops;
      bestInsertion.route.orders.push(order);
    } else {
      throw new Error(`Unable to place order ${order.load_id} into any PDP route.`);
    }
  }

  // Convert activeRoutes into explicit Bobtail / Empty / Loaded trip legs
  const allocations = [];
  const trips = [];
  let seq = 1;
  let total_revenue_usd = 0;
  let total_driver_cost_usd = 0;
  let total_fuel_cost_usd = 0;
  let total_estimated_profit_usd = 0;

  for (const r of activeRoutes) {
    const trl = r.trailer;
    const firstTerminal = r.stops[0].terminal;

    let bestTrk = null;
    let bestScore = Infinity;
    let bestBobtail = null;
    let bestEmpty = null;
    for (const trk of tractors) {
      if (trk.status !== 'Available') continue;
      if (!checkPdpRouteFeasible(r.stops, trl, trk)) continue;
      const b = distanceLookup(trk.current_terminal, trl.current_terminal);
      const e = distanceLookup(trl.current_terminal, firstTerminal);
      const score = b.distance_miles + e.distance_miles;
      if (score < bestScore) {
        bestScore = score;
        bestTrk = trk;
        bestBobtail = b;
        bestEmpty = e;
      }
    }
    if (!bestTrk) throw new Error('No available tractor to haul PDP route.');

    if (bestBobtail.distance_miles > 0 && bestTrk.current_terminal !== trl.current_terminal) {
      const econ = calculateTripCost({
        weight_lbs: 0, loaded_miles: 0, empty_miles: bestBobtail.distance_miles,
        rate_per_lb_mile: rate, driver_cpm, diesel_price, tractor_mpg: bestTrk.mpg
      });
      trips.push({
        sequence_no: seq++, is_empty_reposition: true, leg_type: 'Bobtail',
        tractor_unit_id: bestTrk.id, tractor_unit_number: bestTrk.unit_number, tractor_origin: bestTrk.current_terminal,
        trailer_unit_id: null, trailer_unit_number: null,
        origin_terminal: bestTrk.current_terminal, destination_terminal: trl.current_terminal,
        empty_miles: round2(bestBobtail.distance_miles), loaded_miles: 0,
        distance_source: bestBobtail.source_type || 'preloaded_matrix',
        weight_lbs: 0, volume_cuft: 0, pallet_count: 0, order_ids: [], pickup_ids: [],
        snapshot: { rate_used: rate, driver_cpm_used: driver_cpm, diesel_price_used: diesel_price, mpg_used: bestTrk.mpg },
        economics: econ
      });
      total_revenue_usd += econ.revenue_usd;
      total_driver_cost_usd += econ.driver_cost_usd;
      total_fuel_cost_usd += econ.fuel_cost_usd;
      total_estimated_profit_usd += econ.estimated_profit_usd;
      bestTrk.current_terminal = trl.current_terminal;
    }

    if (bestEmpty.distance_miles > 0 && trl.current_terminal !== firstTerminal) {
      const econ = calculateTripCost({
        weight_lbs: 0, loaded_miles: 0, empty_miles: bestEmpty.distance_miles,
        rate_per_lb_mile: rate, driver_cpm, diesel_price, tractor_mpg: bestTrk.mpg,
        trailer_fuel_bonus_pct: trl.has_side_skirt ? (trl.skirt_fuel_bonus_pct || 0) : 0
      });
      trips.push({
        sequence_no: seq++, is_empty_reposition: true, leg_type: 'Empty',
        tractor_unit_id: bestTrk.id, tractor_unit_number: bestTrk.unit_number, tractor_origin: bestTrk.current_terminal,
        trailer_unit_id: trl.id, trailer_unit_number: trl.unit_number,
        origin_terminal: trl.current_terminal, destination_terminal: firstTerminal,
        empty_miles: round2(bestEmpty.distance_miles), loaded_miles: 0,
        distance_source: bestEmpty.source_type || 'preloaded_matrix',
        weight_lbs: 0, volume_cuft: 0, pallet_count: 0, order_ids: [], pickup_ids: [],
        snapshot: { rate_used: rate, driver_cpm_used: driver_cpm, diesel_price_used: diesel_price, mpg_used: bestTrk.mpg },
        economics: econ
      });
      total_revenue_usd += econ.revenue_usd;
      total_driver_cost_usd += econ.driver_cost_usd;
      total_fuel_cost_usd += econ.fuel_cost_usd;
      total_estimated_profit_usd += econ.estimated_profit_usd;
      bestTrk.current_terminal = firstTerminal;
      trl.current_terminal = firstTerminal;
    }

    const distinctOrigins = new Set(r.orders.map((o) => o.origin_terminal));
    const isPdpRoute = distinctOrigins.size > 1;
    const isMultiStop = r.stops.length > 2;

    for (const o of r.orders) {
      allocations.push({
        order_id: o.id, load_id: o.load_id,
        trailer_unit_id: trl.id, trailer_unit_number: trl.unit_number,
        origin_terminal: o.origin_terminal, destination_terminal: o.destination_terminal,
        weight_lbs: o.weight_lbs, volume_cuft: o.volume_cuft, pallet_count: o.pallet_count || 0,
        reservation_note: null,
        is_multi_stop: isMultiStop,
        is_pdp: isPdpRoute
      });
    }

    // Walk stops emitting one leg per transition i -> i+1
    let onboard = [];
    for (let i = 0; i < r.stops.length - 1; i++) {
      const fromStop = r.stops[i];
      const toStop = r.stops[i + 1];

      // Process drops then pickups at fromStop
      const dropIdsHere = new Set(fromStop.drops.map((o) => o.id));
      onboard = onboard.filter((o) => !dropIdsHere.has(o.id));
      onboard.push(...fromStop.pickups);

      const legDistInfo = distanceLookup(fromStop.terminal, toStop.terminal);
      const legMiles = legDistInfo.distance_miles;
      const carriedW = onboard.reduce((s, o) => s + o.weight_lbs, 0);
      const carriedV = onboard.reduce((s, o) => s + o.volume_cuft, 0);
      const carriedP = onboard.reduce((s, o) => s + (o.pallet_count || 0), 0);

      const droppingAtNext = toStop.drops;
      const legRev = droppingAtNext.reduce((sum, o) => sum + orderRevenue(o, distanceLookup, rate), 0);
      const isEmptyLeg = carriedW <= 1e-6;

      const econ = calculateTripCost({
        weight_lbs: carriedW,
        loaded_miles: isEmptyLeg ? 0 : legMiles,
        empty_miles: isEmptyLeg ? legMiles : 0,
        rate_per_lb_mile: rate, driver_cpm, diesel_price, tractor_mpg: bestTrk.mpg,
        revenue_override_usd: isEmptyLeg ? 0 : legRev
      });

      trips.push({
        sequence_no: seq++,
        is_empty_reposition: isEmptyLeg,
        leg_type: isEmptyLeg ? 'Empty' : 'Loaded',
        is_multi_stop: isMultiStop,
        is_pdp: isPdpRoute,
        tractor_unit_id: bestTrk.id, tractor_unit_number: bestTrk.unit_number, tractor_origin: fromStop.terminal,
        trailer_unit_id: trl.id, trailer_unit_number: trl.unit_number,
        reefer_fuel_burn_gph: trl.reefer_fuel_burn_gph ?? null,
        origin_terminal: fromStop.terminal, destination_terminal: toStop.terminal,
        empty_miles: isEmptyLeg ? round2(legMiles) : 0,
        loaded_miles: isEmptyLeg ? 0 : round2(legMiles),
        distance_source: legDistInfo.source_type || 'preloaded_matrix',
        weight_lbs: carriedW, volume_cuft: carriedV, pallet_count: carriedP,
        order_ids: droppingAtNext.map((o) => o.load_id),
        pickup_ids: fromStop.pickups.map((o) => o.load_id),
        snapshot: { rate_used: rate, driver_cpm_used: driver_cpm, diesel_price_used: diesel_price, mpg_used: bestTrk.mpg },
        economics: econ
      });

      total_revenue_usd += econ.revenue_usd;
      total_driver_cost_usd += econ.driver_cost_usd;
      total_fuel_cost_usd += econ.fuel_cost_usd;
      total_estimated_profit_usd += econ.estimated_profit_usd;
    }

    const lastTerminal = r.stops[r.stops.length - 1].terminal;
    bestTrk.current_terminal = lastTerminal;
    trl.current_terminal = lastTerminal;
  }

  return {
    solver_status: 'Feasible',
    algorithm_name: 'PDP En-Route Pickup & Delivery + Empty Reposition',
    allocations,
    trips,
    total_revenue_usd: round2(total_revenue_usd),
    total_driver_cost_usd: round2(total_driver_cost_usd),
    total_fuel_cost_usd: round2(total_fuel_cost_usd),
    total_estimated_profit_usd: round2(total_estimated_profit_usd)
  };
}

export function evaluateDispatchSequence({
  orders,
  tractorsInput,
  trailersInput,
  distanceLookup,
  settings,
  timeBudgetMs = 1500,
  onProgress = null,
  shouldStop = null
}) {
  if (!orders || orders.length === 0) {
    throw new Error('At least one open order is required to run dispatch.');
  }

  const tStart = Date.now();
  const candidates = [];
  const errors = [];
  let searchMode = 'exact-dfs';
  let stoppedByUser = false;

  for (const allowMultiStop of [false, true]) {
    for (const preferTime of [false, true]) {
      try {
        const batches = buildBatches(orders, trailersInput, allowMultiStop, tractorsInput);
        const base = allowMultiStop
          ? 'Multi-Stop LTL + Trailer Reuse / Empty Reposition'
          : 'Point-to-Point + Trailer Reuse / Empty Reposition';
        const label = preferTime ? `${base} [Parallel Time-Aware]` : base;
        candidates.push(
          simulateBatchSequence({
            batches, tractorsInput, trailersInput, distanceLookup, settings, algorithmLabel: label, preferTime
          })
        );
      } catch (err) {
        errors.push(err.message);
      }
    }
  }

  try {
    candidates.push(
      buildPdpCandidate({ orders, tractorsInput, trailersInput, distanceLookup, settings })
    );
  } catch (err) {
    errors.push(err.message);
  }

  const dayCabHardMaxMiles = Number(settings?.day_cab_hard_max_miles) > 0 ? Number(settings.day_cab_hard_max_miles) : DEFAULT_DAY_CAB_HARD_MAX_MILES;
  const availTractors = tractorsInput.filter((t) => t.status === 'Available');
  const availTrailers = trailersInput.filter((t) => t.status === 'Available' && !(t.trailer_type === 'Tanker' && t.tank_clean_status === 'Dirty'));
  const MAX_JOINT_CANDIDATES = 400;
  let jointCandidatesAdded = 0;
  let exactSearchComplete = true;

  const batchDueHours = (b) => Math.min(...(b.orders || []).map((o) => Number(o.due_in_hours) > 0 ? Number(o.due_in_hours) : 24));
  const batchEstMiles = (b) => {
    const stops = chooseBestStopOrder(b, distanceLookup);
    let m = 0, cur = b.origin_terminal;
    for (const st of stops) { m += distanceLookup(cur, st).distance_miles; cur = st; }
    return m;
  };
  const batchNearestDist = (b) => {
    const reqType = b.required_trailer_type || 'Dry Van';
    const matchingTrls = availTrailers.filter((trl) => (trl.trailer_type || 'Dry Van') === reqType);
    const pool = matchingTrls.length > 0 ? matchingTrls : availTractors;
    if (pool.length === 0) return 0;
    let best = Infinity;
    for (const u of pool) {
      if (u.current_terminal === b.origin_terminal) return 0;
      const d = distanceLookup(u.current_terminal, b.origin_terminal);
      const mi = Number(typeof d === 'object' && d !== null ? d.distance_miles : d);
      if (Number.isFinite(mi) && mi < best) best = mi;
    }
    return best === Infinity ? 0 : best;
  };
  const dedupeBatchOrderings = (baseBatches) => {
    const sigs = new Set();
    const out = [];
    const add = (arr) => {
      const sig = arr.map((b) => b.orders.map((o) => o.load_id).sort().join('+')).join('|');
      if (!sigs.has(sig)) { sigs.add(sig); out.push(arr); }
    };
    // High-value deterministic heuristics first so they always run before any candidate cap
    add(baseBatches.slice().sort((a, b) => batchNearestDist(a) - batchNearestDist(b) || batchDueHours(a) - batchDueHours(b)));
    add(baseBatches.slice().sort((a, b) => batchDueHours(a) - batchDueHours(b)));
    add(baseBatches.slice().sort((a, b) => batchEstMiles(b) - batchEstMiles(a)));
    add(baseBatches.slice().sort((a, b) => (b.dedicated_only ? 1 : 0) - (a.dedicated_only ? 1 : 0) || batchDueHours(a) - batchDueHours(b)));
    add(baseBatches.slice().reverse());
    add(baseBatches);
    // Exact permutations for small batch sets (<= 4 batches -> at most 24 orderings)
    if (baseBatches.length >= 2 && baseBatches.length <= 4) {
      const genPerms = (arr, prefix = []) => {
        if (arr.length === 0) { add(prefix); return; }
        for (let i = 0; i < arr.length; i++) {
          genPerms(arr.slice(0, i).concat(arr.slice(i + 1)), prefix.concat([arr[i]]));
        }
      };
      genPerms(baseBatches);
    }
    return out;
  };

  for (const allowMultiStop of [false, true]) {
    let baseBatches;
    try {
      baseBatches = buildBatches(orders, trailersInput, allowMultiStop, tractorsInput);
    } catch {
      continue;
    }
    const orderings = dedupeBatchOrderings(baseBatches);
    const labelBase = allowMultiStop ? 'Multi-Stop LTL [V3 Joint Search]' : 'Point-to-Point [V3 Joint Search]';

    if (baseBatches.length <= 4 && availTractors.length > 0 && availTrailers.length > 0) {
      for (const orderedBatches of orderings) {
        const chosen = [];
        const trkMilesSoFar = new Map();
        const trkLocSoFar = new Map(availTractors.map((t) => [t.id, t.current_terminal]));
        const trlLocSoFar = new Map(availTrailers.map((t) => [t.id, t.current_terminal]));
        const bMiles = orderedBatches.map(batchEstMiles);

        const dfs = (idx) => {
          if (jointCandidatesAdded >= MAX_JOINT_CANDIDATES) {
            exactSearchComplete = false;
            return;
          }
          if (idx === orderedBatches.length) {
            try {
              candidates.push(simulateBatchSequence({
                batches: orderedBatches,
                tractorsInput,
                trailersInput,
                distanceLookup,
                settings,
                algorithmLabel: labelBase,
                forcedAssignments: chosen.slice()
              }));
              jointCandidatesAdded++;
            } catch {
              // skip infeasible assignment
            }
            return;
          }
          const b = orderedBatches[idx];
          const bLastStop = chooseBestStopOrder(b, distanceLookup).slice(-1)[0] || b.origin_terminal;
          for (const trl of availTrailers) {
            if (!canTrailerFitBatch(trl, b)) continue;
            if (trl.trailer_type === 'Tanker' && chosen.some((c) => c.trailer_id === trl.id)) continue;
            for (const trk of availTractors) {
              if (!canTrailerFitBatch(trl, b, trk)) continue;
              const prevTrkLoc = trkLocSoFar.get(trk.id);
              const prevTrlLoc = trlLocSoFar.get(trl.id);
              const prevMiles = trkMilesSoFar.get(trk.id) || 0;
              const legDeadhead = distanceLookup(prevTrkLoc, prevTrlLoc).distance_miles + distanceLookup(prevTrlLoc, b.origin_terminal).distance_miles;
              const nextMiles = prevMiles + legDeadhead + bMiles[idx];
              if (!isDayCabRangeOk(trk, nextMiles, dayCabHardMaxMiles)) continue;

              chosen.push({ tractor_id: trk.id, trailer_id: trl.id });
              trkMilesSoFar.set(trk.id, nextMiles);
              trkLocSoFar.set(trk.id, bLastStop);
              trlLocSoFar.set(trl.id, bLastStop);
              dfs(idx + 1);
              chosen.pop();
              trkMilesSoFar.set(trk.id, prevMiles);
              trkLocSoFar.set(trk.id, prevTrkLoc);
              trlLocSoFar.set(trl.id, prevTrlLoc);
            }
          }
        };
        dfs(0);
      }
    } else if (baseBatches.length > 4) {
      exactSearchComplete = false;
      searchMode = 'local-search-sa';
      for (const orderedBatches of orderings) {
        for (const preferTime of [false, true]) {
          if (jointCandidatesAdded >= MAX_JOINT_CANDIDATES) break;
          if (typeof shouldStop === 'function' && shouldStop()) {
            stoppedByUser = true;
            break;
          }
          try {
            candidates.push(simulateBatchSequence({
              batches: orderedBatches, tractorsInput, trailersInput, distanceLookup, settings, algorithmLabel: labelBase, preferTime
            }));
            jointCandidatesAdded++;
          } catch {}
        }
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error(errors[0] || 'No feasible dispatch plan found.');
  }

  const dayCabMaxMiles = dayCabHardMaxMiles;
  const dayCabHotelFeeUsd = readNonNegativeSetting(settings, 'day_cab_hotel_fee_usd', DEFAULT_DAY_CAB_HOTEL_FEE_USD);
  const dayCabReturnThresholdMi = readNonNegativeSetting(settings, 'day_cab_return_home_threshold_miles', DEFAULT_DAY_CAB_RETURN_HOME_THRESHOLD_MI);
  const driverCpm = Number(settings?.driver_cpm_usd) >= 0 ? Number(settings.driver_cpm_usd) : 0.65;
  const dieselPrice = Number(settings?.diesel_price_usd_per_gal) >= 0 ? Number(settings.diesel_price_usd_per_gal) : 6.50;
  const tractorById = new Map((tractorsInput || []).map((t) => [t.id, t]));

  const finalizeCandidate = (cand) => {
    annotatePlanWithTiming(cand, orders, tractorsInput, settings);
    const violations = [];
    let hotelCost = 0;
    let hotelCount = 0;
    let returnBobtailMiles = 0;
    let returnBobtailCost = 0;
    let appendedAny = false;

    for (const ts of cand.tractor_schedules || []) {
      const trk = tractorById.get(ts.tractor_unit_id);
      if (!trk) continue;
      if (!isDayCabRangeOk(trk, ts.total_miles, dayCabHardMaxMiles)) {
        violations.push({
          tractor_unit_number: ts.tractor_unit_number,
          cab_type: trk.cab_type,
          total_miles: ts.total_miles,
          limit_miles: dayCabHardMaxMiles
        });
        continue;
      }
      if (trk.cab_type !== 'Day Cab') {
        ts.hotel_cost_usd = 0;
        continue;
      }
      const legs = ts.legs || [];
      if (legs.length === 0) continue;
      const homeTerm = trk.current_terminal;
      const endTerm = legs[legs.length - 1].destination_terminal;

      if (endTerm === homeTerm) {
        ts.hotel_cost_usd = 0;
        continue;
      }

      const rawRet = distanceLookup(endTerm, homeTerm);
      const retMiles = Number(typeof rawRet === 'object' && rawRet !== null ? rawRet.distance_miles : rawRet) || 0;
      const canReturn = retMiles > 0 && (ts.total_miles + retMiles <= dayCabHardMaxMiles + 1e-6);
      const retEcon = retMiles > 0
        ? calculateTripCost({
            weight_lbs: 0,
            loaded_miles: 0,
            empty_miles: retMiles,
            rate_per_lb_mile: 0,
            driver_cpm: driverCpm,
            diesel_price: dieselPrice,
            tractor_mpg: trk.mpg,
            revenue_override_usd: 0
          })
        : null;
      const retCost = retEcon ? round2(retEcon.driver_cost_usd + retEcon.fuel_cost_usd) : Infinity;

      const mustReturnByThreshold = canReturn && retMiles <= dayCabReturnThresholdMi + 1e-6;
      const returnIsCheaper = canReturn && retMiles > dayCabReturnThresholdMi + 1e-6 && retCost < dayCabHotelFeeUsd;

      if (mustReturnByThreshold || returnIsCheaper) {
        cand.trips.push({
          sequence_no: cand.trips.length + 1,
          leg_type: 'Bobtail',
          is_empty_reposition: true,
          is_return_home_bobtail: true,
          tractor_unit_id: trk.id,
          tractor_unit_number: trk.unit_number,
          trailer_unit_id: null,
          trailer_unit_number: null,
          origin_terminal: endTerm,
          destination_terminal: homeTerm,
          empty_miles: round2(retMiles),
          loaded_miles: 0,
          weight_lbs: 0,
          volume_cuft: 0,
          pallet_count: 0,
          order_ids: [],
          pickup_ids: [],
          economics: retEcon
        });
        cand.total_driver_cost_usd = round2((cand.total_driver_cost_usd || 0) + retEcon.driver_cost_usd);
        cand.total_fuel_cost_usd = round2((cand.total_fuel_cost_usd || 0) + retEcon.fuel_cost_usd);
        cand.base_profit_usd = round2((cand.base_profit_usd || 0) - retCost);
        returnBobtailMiles = round2(returnBobtailMiles + retMiles);
        returnBobtailCost = round2(returnBobtailCost + retCost);
        ts.hotel_cost_usd = 0;
        appendedAny = true;
      } else {
        ts.hotel_cost_usd = dayCabHotelFeeUsd;
        hotelCost = round2(hotelCost + dayCabHotelFeeUsd);
        hotelCount++;
      }
    }

    if (appendedAny) {
      annotatePlanWithTiming(cand, orders, tractorsInput, settings);
    }

    cand.day_cab_max_miles_used = dayCabMaxMiles;
    cand.day_cab_hard_max_miles_used = dayCabHardMaxMiles;
    cand.day_cab_hotel_fee_usd_used = dayCabHotelFeeUsd;
    cand.day_cab_return_home_threshold_miles_used = dayCabReturnThresholdMi;
    cand.day_cab_hotel_cost_usd = hotelCost;
    cand.day_cab_hotel_count = hotelCount;
    cand.day_cab_return_bobtail_miles = returnBobtailMiles;
    cand.day_cab_return_bobtail_cost_usd = returnBobtailCost;
    cand.total_estimated_profit_usd = round2((cand.total_estimated_profit_usd || 0) - hotelCost);
    cand.range_violations = violations;
    cand.range_feasible = violations.length === 0;
    return cand;
  };

  const rangeFeasible = [];
  for (const cand of candidates) {
    finalizeCandidate(cand);
    if (cand.range_feasible) rangeFeasible.push(cand);
  }
  if (rangeFeasible.length === 0) {
    throw new Error(`All feasible routes exceed the Day Cab hard max range (${dayCabHardMaxMiles} mi). A Sleeper tractor is required.`);
  }
  rangeFeasible.sort(compareDispatchPlans);
  let best = rangeFeasible[0];
  let totalEvaluated = candidates.length;

  // Track best plan per real-world dispatcher objective (up to 5: Max Profit, Min Lateness, Min Deadhead, Fastest Time, Shortest Distance)
  const calcEmptyTotal = (p) => round2((p.trips || []).reduce((s, tr) => s + (Number(tr.empty_miles) || 0), 0));
  const calcTotalMiles = (p) => round2((p.trips || []).reduce((s, tr) => s + (Number(tr.empty_miles) || 0) + (Number(tr.loaded_miles) || 0), 0));
  const calcTotalTime = (p) => Number(p.makespan_min ?? p.total_drive_min ?? Infinity);
  const compareMinLateness = (a, b) => {
    const ld = (a.late_order_count || 0) - (b.late_order_count || 0);
    if (ld !== 0) return ld;
    const lm = (a.total_late_min || 0) - (b.total_late_min || 0);
    if (lm !== 0) return lm;
    const pd = (b.total_estimated_profit_usd || 0) - (a.total_estimated_profit_usd || 0);
    if (Math.abs(pd) > 1e-6) return pd;
    return calcEmptyTotal(a) - calcEmptyTotal(b);
  };
  const compareMinDeadhead = (a, b) => {
    const ed = calcEmptyTotal(a) - calcEmptyTotal(b);
    if (Math.abs(ed) > 0.1) return ed;
    const pd = (b.total_estimated_profit_usd || 0) - (a.total_estimated_profit_usd || 0);
    if (Math.abs(pd) > 1e-6) return pd;
    return (a.late_order_count || 0) - (b.late_order_count || 0);
  };
  const compareFastestTime = (a, b) => {
    const td = calcTotalTime(a) - calcTotalTime(b);
    if (td !== 0) return td;
    const pd = (b.total_estimated_profit_usd || 0) - (a.total_estimated_profit_usd || 0);
    if (Math.abs(pd) > 1e-6) return pd;
    return calcTotalMiles(a) - calcTotalMiles(b);
  };
  const compareShortestDist = (a, b) => {
    const md = calcTotalMiles(a) - calcTotalMiles(b);
    if (Math.abs(md) > 0.1) return md;
    const pd = (b.total_estimated_profit_usd || 0) - (a.total_estimated_profit_usd || 0);
    if (Math.abs(pd) > 1e-6) return pd;
    return calcTotalTime(a) - calcTotalTime(b);
  };
  let bestMinLate = rangeFeasible[0];
  let bestMinDeadhead = rangeFeasible[0];
  let bestFastest = rangeFeasible[0];
  let bestShortest = rangeFeasible[0];
  for (const rf of rangeFeasible) {
    if (compareMinLateness(rf, bestMinLate) < 0) bestMinLate = rf;
    if (compareMinDeadhead(rf, bestMinDeadhead) < 0) bestMinDeadhead = rf;
    if (compareFastestTime(rf, bestFastest) < 0) bestFastest = rf;
    if (compareShortestDist(rf, bestShortest) < 0) bestShortest = rf;
  }

  // V3.1.0: Time-budgeted Simulated Annealing + Top-K Local Search for > 4 batches
  const budgetMs = Math.max(0, Number(timeBudgetMs) || 0);
  if (searchMode === 'local-search-sa' && budgetMs > 0 && !stoppedByUser && availTractors.length > 0 && availTrailers.length > 0) {
    const TOP_K_PAIRS = 6;
    const saLabel = 'Multi-Stop / P2P [V3.1 Local Search SA]';
    const batchPools = [];
    for (const allowMS of [false, true]) {
      try {
        const b = buildBatches(orders, trailersInput, allowMS, tractorsInput);
        if (b.length > 0) {
          const topPairsByBatch = b.map((batch) => {
            const pairs = [];
            for (const trl of availTrailers) {
              if (!canTrailerFitBatch(trl, batch)) continue;
              const trlDist = distanceLookup(trl.current_terminal, batch.origin_terminal).distance_miles;
              for (const trk of availTractors) {
                if (!canTrailerFitBatch(trl, batch, trk)) continue;
                const deadhead = distanceLookup(trk.current_terminal, trl.current_terminal).distance_miles + trlDist;
                pairs.push({ tractor_id: trk.id, trailer_id: trl.id, deadhead });
              }
            }
            pairs.sort((p1, p2) => p1.deadhead - p2.deadhead);
            return pairs.slice(0, TOP_K_PAIRS);
          });
          batchPools.push({ allowMS, batches: b, topPairsByBatch });
        }
      } catch {}
    }

    if (batchPools.length > 0) {
      // Deterministic lightweight PRNG (Mulberry32) so tests stay repeatable
      let rngState = 0x5f3759df ^ (orders.length * 2654435761);
      const rand = () => {
        rngState = (rngState + 0x6d2b79f5) | 0;
        let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };

      const pool = batchPools[batchPools.length - 1];
      let curIndices = pool.batches.map((_, idx) => idx);
      let curPreferTime = false;
      let curPlan = best;
      const tInit = Math.max(150, Math.abs(best.total_estimated_profit_usd || 0) * 0.12);
      const tMin = 10;

      // Seed initial assignment vector from Top-K closest pairs
      let curAssign = pool.batches.map((_, idx) => {
        const opts = pool.topPairsByBatch[idx];
        return opts.length > 0 ? { tractor_id: opts[0].tractor_id, trailer_id: opts[0].trailer_id } : null;
      });
      const canUseAssign = curAssign.every(Boolean);

      if (typeof onProgress === 'function') {
        onProgress({ ...best, iterations: totalEvaluated, search_mode: searchMode, elapsed_ms: Date.now() - tStart });
      }

      const SA_HARD_CAP = 600;
      let saStep = 0;
      while (saStep < SA_HARD_CAP && (Date.now() - tStart) < budgetMs) {
        if (typeof shouldStop === 'function' && shouldStop()) {
          stoppedByUser = true;
          break;
        }
        saStep++;
        const nextIndices = curIndices.slice();
        const nextAssign = curAssign.slice();
        let nextPreferTime = curPreferTime;
        const moveRoll = rand();
        const n = nextIndices.length;

        if (n >= 2 && moveRoll < 0.35) {
          // Swap two batch positions
          const i = Math.floor(rand() * n);
          let j = Math.floor(rand() * (n - 1));
          if (j >= i) j++;
          [nextIndices[i], nextIndices[j]] = [nextIndices[j], nextIndices[i]];
        } else if (n >= 2 && moveRoll < 0.65) {
          // Relocate a batch to another position
          const i = Math.floor(rand() * n);
          const j = Math.floor(rand() * n);
          if (i !== j) {
            const [item] = nextIndices.splice(i, 1);
            nextIndices.splice(j, 0, item);
          }
        } else if (canUseAssign && moveRoll < 0.92) {
          // Reassign one batch to a Top-K compatible (tractor, trailer) pair
          const bi = Math.floor(rand() * n);
          const bOrigIdx = nextIndices[bi];
          const opts = pool.topPairsByBatch[bOrigIdx];
          if (opts && opts.length > 1) {
            const pick = opts[Math.floor(rand() * opts.length)];
            nextAssign[bOrigIdx] = { tractor_id: pick.tractor_id, trailer_id: pick.trailer_id };
          }
        } else {
          nextPreferTime = !nextPreferTime;
        }

        const usePool = (saStep % 7 === 0 && batchPools.length > 1) ? batchPools[0] : pool;
        const orderedBatches = (usePool === pool)
          ? nextIndices.map((idx) => pool.batches[idx])
          : usePool.batches.slice().sort(() => rand() - 0.5);
        const forcedAssignments = (usePool === pool && canUseAssign && saStep % 2 === 1)
          ? nextIndices.map((idx) => nextAssign[idx])
          : null;

        try {
          const cand = simulateBatchSequence({
            batches: orderedBatches,
            tractorsInput,
            trailersInput,
            distanceLookup,
            settings,
            algorithmLabel: saLabel,
            preferTime: nextPreferTime,
            forcedAssignments
          });
          totalEvaluated++;
          finalizeCandidate(cand);
          if (!cand.range_feasible) continue;
          if (compareMinLateness(cand, bestMinLate) < 0) bestMinLate = cand;
          if (compareMinDeadhead(cand, bestMinDeadhead) < 0) bestMinDeadhead = cand;
          if (compareFastestTime(cand, bestFastest) < 0) bestFastest = cand;
          if (compareShortestDist(cand, bestShortest) < 0) bestShortest = cand;

          if (compareDispatchPlans(cand, best) < 0) {
            best = cand;
            curPlan = cand;
            curIndices = nextIndices;
            curAssign = nextAssign;
            curPreferTime = nextPreferTime;
            if (typeof onProgress === 'function') {
              onProgress({ ...best, iterations: totalEvaluated, search_mode: searchMode, elapsed_ms: Date.now() - tStart });
            }
          } else if (compareDispatchPlans(cand, curPlan) < 0) {
            curPlan = cand;
            curIndices = nextIndices;
            curAssign = nextAssign;
            curPreferTime = nextPreferTime;
          } else {
            const progress = Math.min(1, (Date.now() - tStart) / budgetMs);
            const temp = tInit * Math.pow(tMin / tInit, progress);
            const loss = (curPlan.total_estimated_profit_usd || 0) - (cand.total_estimated_profit_usd || 0);
            if (loss >= 0 && rand() < Math.exp(-loss / temp)) {
              curPlan = cand;
              curIndices = nextIndices;
              curAssign = nextAssign;
              curPreferTime = nextPreferTime;
            }
          }
        } catch {
          totalEvaluated++;
        }
      }
    }
  }

  const elapsedMs = Math.max(0, Date.now() - tStart);
  const rejects = findPhysicallyInfeasibleOrders(orders, distanceLookup, settings);
  const finalizeMeta = (p) => {
    p.iterations = totalEvaluated;
    p.search_mode = searchMode;
    p.elapsed_ms = elapsedMs;
    p.stopped_by_user = stoppedByUser;
    p.empty_miles_total = calcEmptyTotal(p);
    p.solver_status = p.late_order_count > 0
      ? 'Best Found (With Late Orders)'
      : (orders.length === 1 ? 'Optimal' : 'Best Found');
    p.recommended_rejects = rejects;
    return p;
  };
  const planSig = (p) => [
    Math.round((p.total_estimated_profit_usd || 0) * 100),
    p.late_order_count || 0,
    p.total_late_min || 0,
    Math.round(calcEmptyTotal(p) * 10),
    (p.trips || []).map((tr) => `${tr.tractor_unit_number}:${tr.trailer_unit_number || '-'}:${tr.origin_terminal}>${tr.destination_terminal}`).join('|')
  ].join('#');

  const rawOptions = [
    { key: 'max_profit', label: 'Max Profit', desc: 'Highest net profit after penalties', plan: finalizeMeta({ ...best }) },
    { key: 'min_lateness', label: 'Min Lateness', desc: 'Fewest late orders & delay time', plan: finalizeMeta({ ...bestMinLate }) },
    { key: 'min_deadhead', label: 'Min Deadhead', desc: 'Shortest empty / bobtail miles', plan: finalizeMeta({ ...bestMinDeadhead }) },
    { key: 'fastest_time', label: 'Fastest Time', desc: 'Lowest total completion time (live traffic)', plan: finalizeMeta({ ...bestFastest }) },
    { key: 'shortest_distance', label: 'Shortest Distance', desc: 'Lowest total highway miles', plan: finalizeMeta({ ...bestShortest }) }
  ];
  const sigToOption = new Map();
  const options = [];
  for (const opt of rawOptions) {
    const sig = planSig(opt.plan);
    if (sigToOption.has(sig)) {
      const existing = sigToOption.get(sig);
      if (!existing.option_label.includes(opt.label)) {
        existing.option_label = `${existing.option_label} · ${opt.label}`;
      }
      continue;
    }
    opt.plan.option_key = opt.key;
    opt.plan.option_label = opt.label;
    opt.plan.option_desc = opt.desc;
    opt.plan.total_miles = calcTotalMiles(opt.plan);
    sigToOption.set(sig, opt.plan);
    options.push(opt.plan);
  }

  finalizeMeta(best);
  best.option_key = options[0]?.option_key || 'max_profit';
  best.option_label = options[0]?.option_label || 'Max Profit';
  best.option_desc = options[0]?.option_desc || 'Highest net profit after penalties';
  best.alternative_plans = options;
  return best;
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

function readNonNegativeSetting(settings, key, fallback) {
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
export function compareDispatchPlans(a, b) {
  const profDiff = (b.total_estimated_profit_usd || 0) - (a.total_estimated_profit_usd || 0);
  if (Math.abs(profDiff) > 1e-6) return profDiff;
  const lateCntDiff = (a.late_order_count || 0) - (b.late_order_count || 0);
  if (lateCntDiff !== 0) return lateCntDiff;
  const lateMinDiff = (a.total_late_min || 0) - (b.total_late_min || 0);
  if (lateMinDiff !== 0) return lateMinDiff;
  return (a.day_cab_return_bobtail_miles || 0) - (b.day_cab_return_bobtail_miles || 0);
}

/**
 * Annotates a dispatch plan with integer-minute timing from global t = 0,
 * pallet-based dock loading/unloading, pre-loading when a trailer is ready
 * before the tractor, drop-and-hook check-in time, late-order penalties,
 * and dual schedules: order_schedules (Order-Centric) and tractor_schedules (Tractor-Centric).
 */
export function annotatePlanWithTiming(plan, orders, tractorsInput = [], settings = {}) {
  const avgSpeedMph = Number(settings?.avg_speed_mph) > 0 ? Number(settings.avg_speed_mph) : DEFAULT_AVG_SPEED_MPH;
  const defaultServiceMin = readNonNegativeSetting(settings, 'default_service_minutes', 0);
  const baseDockMin = readNonNegativeSetting(settings, 'base_dock_minutes', DEFAULT_BASE_DOCK_MINUTES);
  const minPerPallet = readNonNegativeSetting(settings, 'minutes_per_pallet', DEFAULT_MINUTES_PER_PALLET);
  const dropHookMin = readNonNegativeSetting(settings, 'drop_hook_minutes', DEFAULT_DROP_HOOK_MINUTES);
  const liquidPumpRateGpm = Number(settings?.liquid_pump_rate_gpm) > 0 ? Number(settings.liquid_pump_rate_gpm) : DEFAULT_LIQUID_PUMP_RATE_GPM;
  const latePenaltyPerOrder = readNonNegativeSetting(settings, 'late_penalty_usd_per_order', DEFAULT_LATE_PENALTY_USD);
  const preTripMin = Math.round(readNonNegativeSetting(settings, 'pre_trip_minutes', 0));
  const postTripMin = Math.round(readNonNegativeSetting(settings, 'post_trip_minutes', 0));

  const orderByLoadId = new Map((orders || []).map((o) => [o.load_id, o]));
  const tractorTimeMin = new Map();
  for (const trk of tractorsInput || []) {
    tractorTimeMin.set(trk.id, Math.max(0, Math.round(Number(trk.available_at_min) || 0)));
  }
  const trailerTimeMin = new Map();
  const onboardByTrailer = new Map();
  const lastTrailerByTractor = new Map();
  const lastStopByTractor = new Map();
  const preTripDoneByTractor = new Set();
  const orderLegsMap = new Map((orders || []).map((o) => [o.load_id, []]));
  const tractorMap = new Map();

  let makespanMin = 0;

  for (let i = 0; i < plan.trips.length; i++) {
    const trip = plan.trips[i];
    const trkId = trip.tractor_unit_id;
    const trlId = trip.trailer_unit_id;
    const legMiles = (Number(trip.empty_miles) || 0) + (Number(trip.loaded_miles) || 0);
    const driveMin = resolveLegDriveMinutes(trip.origin_terminal, trip.destination_terminal, legMiles, settings);

    const rawStartTrk = tractorTimeMin.get(trkId) || 0;
    let preTripStartMin = null;
    let preTripEndMin = null;
    let startTrk = rawStartTrk;
    if (!preTripDoneByTractor.has(trkId)) {
      preTripDoneByTractor.add(trkId);
      if (preTripMin > 0) {
        preTripStartMin = rawStartTrk;
        preTripEndMin = rawStartTrk + preTripMin;
        startTrk = preTripEndMin;
      }
    }
    const startTrl = trlId != null ? (trailerTimeMin.get(trlId) || 0) : 0;

    if (trlId != null && !onboardByTrailer.has(trlId)) {
      onboardByTrailer.set(trlId, new Set());
    }
    const onboard = trlId != null ? onboardByTrailer.get(trlId) : null;
    const hadOnboard = onboard ? onboard.size > 0 : false;

    const legType = trip.leg_type || (trip.is_empty_reposition ? (trlId != null ? 'Empty' : 'Bobtail') : 'Loaded');
    const isLoadedLeg = legType === 'Loaded';

    // Determine orders picked up at this leg's origin
    let pickupIds = Array.isArray(trip.pickup_ids) ? trip.pickup_ids.slice() : [];
    if (isLoadedLeg && pickupIds.length === 0 && !hadOnboard && Array.isArray(trip.order_ids)) {
      pickupIds = trip.order_ids.slice();
    }
    const loadPallets = isLoadedLeg
      ? pickupIds.reduce((sum, oid) => sum + Math.max(0, Number((orderByLoadId.get(oid)?.pallet_count ?? orderByLoadId.get(oid)?.pallets)) || 0), 0)
      : 0;
    const isTankerLeg = isLoadedLeg && (
      pickupIds.some((oid) => orderByLoadId.get(oid)?.required_trailer_type === 'Tanker') ||
      (Array.isArray(trip.order_ids) && trip.order_ids.some((oid) => orderByLoadId.get(oid)?.required_trailer_type === 'Tanker'))
    );
    const loadGal = isTankerLeg
      ? pickupIds.reduce((sum, oid) => sum + Math.max(0, Number(orderByLoadId.get(oid)?.volume_gal) || 0), 0)
      : 0;
    const prevStop = lastStopByTractor.get(trkId);
    const sameTerminalAfterUnload = Boolean(
      prevStop &&
      prevStop.terminal === trip.origin_terminal &&
      prevStop.had_unload_check_in
    );
    const loadDockBaseMin = isLoadedLeg && !sameTerminalAfterUnload && (loadPallets > 0 || loadGal > 0 || pickupIds.length > 0)
      ? Math.round(baseDockMin)
      : 0;
    const loadPalletMin = isLoadedLeg
      ? (isTankerLeg ? Math.ceil(loadGal / liquidPumpRateGpm) : Math.round(loadPallets * minPerPallet))
      : 0;
    const loadMin = isLoadedLeg ? (loadDockBaseMin + loadPalletMin) : 0;

    // Pre-load logic: if trailer is already at origin before tractor arrives and cargo is empty,
    // loading begins at startTrl (earliest t = 0). If finished before tractor arrives, tractor only pays drop_hook_minutes.
    const pickupGateMin = isLoadedLeg
      ? pickupIds.reduce((mx, oid) => {
          const ep = Number(orderByLoadId.get(oid)?.earliest_pickup_min);
          return (Number.isFinite(ep) && ep > 0) ? Math.max(mx, Math.round(ep)) : mx;
        }, 0)
      : 0;
    const trlReadyAtOrigin = Math.max(startTrl, pickupGateMin);
    const pickupWaitMin = isLoadedLeg ? Math.max(0, pickupGateMin - Math.max(startTrk, startTrl)) : 0;

    let preloaded = false;
    let departMin = 0;
    let dropHookUsed = 0;
    let loadStartMin = Math.max(startTrk, trlReadyAtOrigin);
    if (isLoadedLeg && !isTankerLeg && trlId != null && !hadOnboard && loadMin > 0 && trlReadyAtOrigin < startTrk) {
      preloaded = true;
      loadStartMin = trlReadyAtOrigin;
      const loadDoneMin = trlReadyAtOrigin + loadMin;
      if (startTrk >= loadDoneMin) {
        dropHookUsed = Math.round(dropHookMin);
        departMin = startTrk + dropHookUsed;
      } else {
        departMin = loadDoneMin;
      }
    } else {
      const readyMin = Math.max(startTrk, trlReadyAtOrigin);
      const prevTrlId = lastTrailerByTractor.has(trkId) ? lastTrailerByTractor.get(trkId) : undefined;
      if (!isLoadedLeg && legType === 'Empty' && trlId != null && prevTrlId === null) {
        // Tractor arrived Bobtail and hooks onto an empty trailer (e.g. T03 picking up TK01FG at SAC)
        dropHookUsed = Math.round(dropHookMin);
        loadStartMin = readyMin;
        departMin = readyMin + dropHookUsed;
      } else {
        // Tanker cannot pre-load: actual loading begins AFTER Check-in/BOL completes
        loadStartMin = isTankerLeg ? (readyMin + loadDockBaseMin) : readyMin;
        departMin = readyMin + loadMin;
      }
    }

    const originWaitMin = Math.max(0, departMin - startTrk);
    const trailerWaitMin = (!preloaded && isLoadedLeg) ? Math.max(0, startTrl - startTrk) : 0;
    const arriveMin = departMin + driveMin;

    // Determine orders dropped off at this leg's destination
    const dropIds = isLoadedLeg && Array.isArray(trip.order_ids) ? trip.order_ids.slice() : [];
    const unloadPallets = isLoadedLeg
      ? dropIds.reduce((sum, oid) => sum + Math.max(0, Number((orderByLoadId.get(oid)?.pallet_count ?? orderByLoadId.get(oid)?.pallets)) || 0), 0)
      : 0;
    const unloadGal = isTankerLeg
      ? dropIds.reduce((sum, oid) => sum + Math.max(0, Number(orderByLoadId.get(oid)?.volume_gal) || 0), 0)
      : 0;
    const unloadDockBaseMin = isLoadedLeg && (unloadPallets > 0 || unloadGal > 0 || dropIds.length > 0) ? Math.round(baseDockMin) : 0;
    const unloadPalletMin = isLoadedLeg
      ? (isTankerLeg ? Math.ceil(unloadGal / liquidPumpRateGpm) : Math.round(unloadPallets * minPerPallet))
      : 0;
    const unloadMin = isLoadedLeg ? (unloadDockBaseMin + unloadPalletMin) : 0;

    const endMin = arriveMin + unloadMin + defaultServiceMin;
    const destWaitMin = unloadMin + defaultServiceMin;
    const serviceMin = loadMin + unloadMin + defaultServiceMin;

    trip.leg_index = i;
    trip.avg_speed_mph_used = (legMiles > 0 && driveMin > 0) ? round2(legMiles / (driveMin / 60)) : avgSpeedMph;
    trip.drive_min = driveMin;
    trip.load_min = loadMin;
    trip.load_dock_base_min = loadDockBaseMin;
    trip.load_pallet_min = loadPalletMin;
    trip.unload_min = unloadMin;
    trip.unload_dock_base_min = unloadDockBaseMin;
    trip.unload_pallet_min = unloadPalletMin;
    trip.trailer_wait_min = trailerWaitMin;
    trip.drop_hook_min = dropHookUsed;
    trip.preloaded = preloaded;
    trip.pickup_wait_min = pickupWaitMin;
    trip.pre_trip_start_min = preTripStartMin;
    trip.pre_trip_end_min = preTripEndMin;
    trip.origin_wait_min = originWaitMin;
    trip.dest_wait_min = destWaitMin;
    trip.service_min = serviceMin;
    trip.load_start_min = loadStartMin;
    trip.start_min = departMin;
    trip.arrive_min = arriveMin;
    trip.end_min = endMin;

    tractorTimeMin.set(trkId, endMin);
    lastTrailerByTractor.set(trkId, trlId != null ? trlId : null);
    lastStopByTractor.set(trkId, { terminal: trip.destination_terminal, had_unload_check_in: unloadDockBaseMin > 0 });
    if (trlId != null) trailerTimeMin.set(trlId, endMin);
    if (endMin > makespanMin) makespanMin = endMin;

    // Track onboard cargo carried across this leg for accurate multi-leg order schedules
    let carriedOrderIds = [];
    if (trlId != null && onboard) {
      for (const pid of pickupIds) onboard.add(pid);
      carriedOrderIds = Array.from(onboard);
      for (const oid of carriedOrderIds) {
        if (!orderLegsMap.has(oid)) orderLegsMap.set(oid, []);
        orderLegsMap.get(oid).push({
          sequence_no: trip.sequence_no,
          leg_index: i,
          origin_terminal: trip.origin_terminal,
          destination_terminal: trip.destination_terminal,
          tractor_unit_id: trkId,
          tractor_unit_number: trip.tractor_unit_number,
          trailer_unit_id: trlId,
          trailer_unit_number: trip.trailer_unit_number,
          distance_mi: round2(legMiles),
          drive_min: driveMin,
          load_min: loadMin,
          unload_min: unloadMin,
          service_min: serviceMin,
          preloaded,
          load_start_min: loadStartMin,
          start_min: departMin,
          arrive_min: arriveMin,
          end_min: endMin,
          dropped_here: dropIds.includes(oid)
        });
      }
      for (const did of dropIds) onboard.delete(did);
    }
    trip.carried_order_ids = carriedOrderIds;

    // Group into Tractor-Centric schedule
    if (!tractorMap.has(trkId)) {
      tractorMap.set(trkId, {
        tractor_unit_id: trkId,
        tractor_unit_number: trip.tractor_unit_number,
        total_miles: 0,
        total_drive_min: 0,
        total_service_min: 0,
        end_min: 0,
        total_revenue_usd: 0,
        total_driver_cost_usd: 0,
        total_fuel_cost_usd: 0,
        total_profit_usd: 0,
        legs: []
      });
    }
    const ts = tractorMap.get(trkId);
    ts.total_miles = round2(ts.total_miles + legMiles);
    ts.total_drive_min += driveMin;
    ts.total_service_min += serviceMin;
    ts.end_min = Math.max(ts.end_min, endMin);
    ts.total_revenue_usd = round2(ts.total_revenue_usd + (trip.economics?.revenue_usd || 0));
    ts.total_driver_cost_usd = round2(ts.total_driver_cost_usd + (trip.economics?.driver_cost_usd || 0));
    ts.total_fuel_cost_usd = round2(ts.total_fuel_cost_usd + (trip.economics?.fuel_cost_usd || 0));
    ts.total_profit_usd = round2(ts.total_profit_usd + (trip.economics?.estimated_profit_usd || 0));
    ts.legs.push({
      sequence_no: trip.sequence_no,
      leg_index: i,
      leg_type: legType,
      origin_terminal: trip.origin_terminal,
      destination_terminal: trip.destination_terminal,
      trailer_unit_id: trlId,
      trailer_unit_number: trip.trailer_unit_number || null,
      carried_order_ids: carriedOrderIds.slice(),
      pickup_ids: pickupIds.slice(),
      drop_ids: dropIds.slice(),
      distance_mi: round2(legMiles),
      drive_min: driveMin,
      load_min: loadMin,
      load_dock_base_min: loadDockBaseMin,
      load_pallet_min: loadPalletMin,
      unload_min: unloadMin,
      unload_dock_base_min: unloadDockBaseMin,
      unload_pallet_min: unloadPalletMin,
      trailer_wait_min: trailerWaitMin,
      drop_hook_min: dropHookUsed,
      preloaded,
      pickup_wait_min: pickupWaitMin,
      pre_trip_start_min: preTripStartMin,
      pre_trip_end_min: preTripEndMin,
      load_start_min: loadStartMin,
      origin_wait_min: originWaitMin,
      dest_wait_min: destWaitMin,
      service_min: serviceMin,
      start_min: departMin,
      arrive_min: arriveMin,
      end_min: endMin,
      economics: trip.economics
    });
  }

  // Build Order-Centric schedule (completion = unloading finished at destination)
  let lateOrderCount = 0;
  let totalLateMin = 0;
  const orderSchedules = [];

  for (const ord of orders || []) {
    const legs = orderLegsMap.get(ord.load_id) || [];
    const dueInHours = Number(ord.due_in_hours) > 0 ? Number(ord.due_in_hours) : 24;
    const deadlineMin = Math.round(dueInHours * 60);
    const deliveryMin = legs.length > 0 ? legs[legs.length - 1].end_min : null;
    const slackMin = deliveryMin != null ? deadlineMin - deliveryMin : null;
    const lateMin = deliveryMin != null ? Math.max(0, deliveryMin - deadlineMin) : 0;
    const onTime = deliveryMin != null && deliveryMin <= deadlineMin;
    if (!onTime && deliveryMin != null) {
      lateOrderCount++;
      totalLateMin += lateMin;
    }
    orderSchedules.push({
      order_id: ord.id,
      load_id: ord.load_id,
      origin_terminal: ord.origin_terminal,
      destination_terminal: ord.destination_terminal,
      weight_lbs: ord.weight_lbs,
      due_in_hours: dueInHours,
      deadline_min: deadlineMin,
      delivery_min: deliveryMin,
      slack_min: slackMin,
      late_min: lateMin,
      on_time: onTime,
      status: deliveryMin == null ? 'Unassigned' : (onTime ? 'On Time' : 'Late'),
      legs
    });
  }

  // Idempotent Reefer fuel cost calculation (dyed diesel, charged by runtime hours on Loaded Reefer legs)
  const reeferDieselPrice = Number(settings.reefer_diesel_price_usd_per_gal ?? 5.9);
  const reeferAmbientGph = Number(settings.reefer_ambient_fuel_burn_gph ?? 0.2);
  let totalReeferFuelCostUsd = 0;
  let totalReeferFuelGal = 0;
  for (const trip of plan.trips || []) {
    const legIds = (Array.isArray(trip.carried_order_ids) && trip.carried_order_ids.length > 0)
      ? trip.carried_order_ids
      : (Array.isArray(trip.order_ids) ? trip.order_ids : []);
    const reeferOrders = legIds.map((oid) => orderByLoadId.get(oid)).filter((o) => o && o.required_trailer_type === 'Reefer');
    const isReeferLoaded = (trip.leg_type === 'Loaded' || !trip.is_empty_reposition) && reeferOrders.length > 0 && (trip.drive_min || 0) > 0;
    if (isReeferLoaded) {
      const tempMode = reeferOrders[0].temp_mode || 'Chilled';
      const baseGph = Number(trip.reefer_fuel_burn_gph ?? 0.8);
      const burnGph = tempMode === 'Ambient' ? reeferAmbientGph : baseGph;
      const runHrs = (Number(trip.drive_min) || 0) / 60.0;
      const gal = round2(runHrs * burnGph);
      const cost = round2(gal * reeferDieselPrice);
      trip.reefer_temp_mode = tempMode;
      trip.reefer_runtime_hours = round2(runHrs);
      trip.reefer_fuel_gal = gal;
      trip.reefer_fuel_cost_usd = cost;
      if (trip.economics) {
        if (trip.economics.base_profit_usd == null) {
          trip.economics.base_profit_usd = round2(trip.economics.estimated_profit_usd || 0);
        }
        trip.economics.reefer_fuel_cost_usd = cost;
        trip.economics.estimated_profit_usd = round2(trip.economics.base_profit_usd - cost);
      }
      totalReeferFuelGal = round2(totalReeferFuelGal + gal);
      totalReeferFuelCostUsd = round2(totalReeferFuelCostUsd + cost);
    }
  }
  plan.total_reefer_fuel_gal = totalReeferFuelGal;
  plan.total_reefer_fuel_cost_usd = totalReeferFuelCostUsd;
  plan.reefer_diesel_price_usd_per_gal_used = reeferDieselPrice;

  // Idempotent late-order penalty & Reefer fuel deduction
  if (plan.base_profit_usd == null) {
    plan.base_profit_usd = round2(plan.total_estimated_profit_usd || 0);
  }
  const latePenaltyUsd = round2(lateOrderCount * latePenaltyPerOrder);
  plan.late_penalty_per_order_usd = latePenaltyPerOrder;
  plan.late_penalty_usd = latePenaltyUsd;
  plan.total_estimated_profit_usd = round2(plan.base_profit_usd - latePenaltyUsd - totalReeferFuelCostUsd);

  const _totMiles = (plan.trips || []).reduce((s, tr) => s + (Number(tr.empty_miles) || 0) + (Number(tr.loaded_miles) || 0), 0);
  const _totDriveMin = (plan.trips || []).reduce((s, tr) => s + (Number(tr.drive_min) || 0), 0);
  plan.avg_speed_mph_used = (_totMiles > 0 && _totDriveMin > 0)
    ? Math.round((_totMiles / (_totDriveMin / 60)) * 10) / 10
    : avgSpeedMph;
  plan.base_dock_minutes_used = baseDockMin;
  plan.minutes_per_pallet_used = minPerPallet;
  plan.drop_hook_minutes_used = dropHookMin;
  plan.liquid_pump_rate_gpm_used = liquidPumpRateGpm;
  if (postTripMin > 0) {
    for (const [trkId, ts] of tractorMap.entries()) {
      const tLegs = ts.legs || [];
      if (tLegs.length === 0) continue;
      const lastLegSummary = tLegs[tLegs.length - 1];
      const ptStart = lastLegSummary.end_min;
      const ptEnd = ptStart + postTripMin;
      lastLegSummary.post_trip_start_min = ptStart;
      lastLegSummary.post_trip_end_min = ptEnd;
      for (let k = plan.trips.length - 1; k >= 0; k--) {
        if (plan.trips[k].tractor_unit_id === trkId) {
          plan.trips[k].post_trip_start_min = ptStart;
          plan.trips[k].post_trip_end_min = ptEnd;
          break;
        }
      }
      ts.end_min = ptEnd;
      if (ptEnd > makespanMin) makespanMin = ptEnd;
    }
  }
  plan.post_trip_minutes_used = postTripMin;
  plan.makespan_min = makespanMin;
  plan.late_order_count = lateOrderCount;
  plan.total_late_min = totalLateMin;
  plan.all_on_time = lateOrderCount === 0;
  plan.order_schedules = orderSchedules;
  plan.tractor_schedules = Array.from(tractorMap.values());
  return plan;
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Builds a chronological per-terminal stop/wait timeline for a tractor schedule.
 * Connects driving legs seamlessly: origin pre-departure wait/load, intermediate stops
 * (unload + optional wait + next load/hook), and final destination unload.
 */
export function buildTractorTerminalStops(tractorSchedule) {
  const legs = tractorSchedule?.legs || [];
  if (legs.length === 0) return [];
  const stops = [];

  const pushLoadParts = (leg, parts, skipCheckIn = false, omitWait = false) => {
    const waitTrl = omitWait ? 0 : Math.max(0, Number(leg.trailer_wait_min) || 0);
    if (leg.preloaded) {
      const waitPickupPre = omitWait ? 0 : Math.max(0, Number(leg.pickup_wait_min) || 0);
      if (waitPickupPre > 0) parts.push(`Wait for Pickup ${formatMinutes(waitPickupPre)}`);
      if ((leg.drop_hook_min || 0) > 0) {
        parts.push(`Drop & Hook ${leg.drop_hook_min}m`);
      } else if ((leg.origin_wait_min || 0) > 0) {
        parts.push(`Pre-load Wait ${leg.origin_wait_min}m`);
      } else {
        parts.push('Pre-load Ready (0m)');
      }
      return;
    }
    const loadTotal = Math.max(0, Number(leg.load_min) || 0);
    if (loadTotal <= 0) {
      const waitPickup = omitWait ? 0 : Math.max(0, Number(leg.pickup_wait_min) || 0);
    if (waitPickup > 0) parts.push(`Wait for Pickup ${formatMinutes(waitPickup)}`);
    const remWaitTrl = Math.max(0, waitTrl - waitPickup);
    if (remWaitTrl > 0) parts.push(`Wait ${formatMinutes(remWaitTrl)}`);
      if ((leg.drop_hook_min || 0) > 0) parts.push(`Drop & Hook ${leg.drop_hook_min}m`);
      return;
    }
    const base = leg.load_dock_base_min != null ? Math.max(0, Number(leg.load_dock_base_min) || 0) : 0;
    const pal = leg.load_pallet_min != null ? Math.max(0, Number(leg.load_pallet_min) || 0) : (loadTotal - base);
    const waitPickup = omitWait ? 0 : Math.max(0, Number(leg.pickup_wait_min) || 0);
    if (waitPickup > 0) parts.push(`Wait for Pickup ${formatMinutes(waitPickup)}`);
    const remWaitTrl = Math.max(0, waitTrl - waitPickup);
    if (remWaitTrl > 0) parts.push(`Wait ${formatMinutes(remWaitTrl)}`);
    if (!skipCheckIn && base > 0) parts.push(`Check-in/BOL ${base}m`);
    if (pal > 0) parts.push(`Load ${pal}m`);
    else if (base === 0 && loadTotal > 0) parts.push(`Load ${loadTotal}m`);
  };

  const pushUnloadParts = (leg, parts) => {
    const unloadTotal = Math.max(0, Number(leg.unload_min) || 0);
    if (unloadTotal <= 0) return false;
    const base = leg.unload_dock_base_min != null ? Math.max(0, Number(leg.unload_dock_base_min) || 0) : 0;
    const pal = leg.unload_pallet_min != null ? Math.max(0, Number(leg.unload_pallet_min) || 0) : (unloadTotal - base);
    // Chronological order: Check-in/BOL FIRST, then Unload
    if (base > 0) parts.push(`Check-in/BOL ${base}m`);
    if (pal > 0) parts.push(`Unload ${pal}m`);
    else if (base === 0 && unloadTotal > 0) parts.push(`Unload ${unloadTotal}m`);
    return base > 0;
  };

  // Origin stop (before Leg 0)
  const first = legs[0];
  if (typeof first.pre_trip_start_min === 'number' && typeof first.pre_trip_end_min === 'number' && first.pre_trip_end_min > first.pre_trip_start_min) {
    const ptDur = Math.max(0, first.pre_trip_end_min - first.pre_trip_start_min);
    stops.push({
      tractor_unit_number: tractorSchedule.tractor_unit_number,
      terminal: first.origin_terminal,
      role: 'Pre-Trip',
      start_min: first.pre_trip_start_min,
      end_min: first.pre_trip_end_min,
      wait_min: ptDur,
      breakdown: 'FMCSA Pre-Trip Inspection'
    });
  }
  const originWait = Math.max(0, Number(first.origin_wait_min) || 0);
  const originParts = [];
  pushLoadParts(first, originParts, false, false);
  if (originParts.length === 0 && originWait > 0) {
    originParts.push(`Wait ${formatMinutes(originWait)}`);
  }
  stops.push({
    tractor_unit_number: tractorSchedule.tractor_unit_number,
    terminal: first.origin_terminal,
    role: 'Origin',
    start_min: Math.max(0, first.start_min - originWait),
    end_min: first.start_min,
    wait_min: originWait,
    breakdown: originParts.length > 0 ? originParts.join(' + ') : 'Ready (0m)'
  });

  // Intermediate & final stops
  for (let i = 0; i < legs.length; i++) {
    const cur = legs[i];
    const next = i + 1 < legs.length ? legs[i + 1] : null;
    const arrive = cur.arrive_min != null ? cur.arrive_min : cur.end_min;
    const parts = [];
    const hadUnloadCheckIn = pushUnloadParts(cur, parts);

    if (next && next.origin_terminal === cur.destination_terminal) {
      const stopEnd = next.start_min;
      const totalWait = Math.max(0, stopEnd - arrive);
      const unload = Math.max(0, Number(cur.unload_min) || 0);
      const nextLoad = Math.max(0, Number(next.load_min) || 0);
      const nextHook = Math.max(0, Number(next.drop_hook_min) || 0);
      // Avoid double-counting Check-in/BOL when continuing straight from unload to load at the same stop
      const skipNextCheckIn = hadUnloadCheckIn && !next.preloaded;
      const nextBaseDedup = skipNextCheckIn ? Math.max(0, Number(next.load_dock_base_min) || 0) : 0;
      const nextWork = (next.preloaded || nextLoad <= 0) ? nextHook : Math.max(0, nextLoad - nextBaseDedup);
      const idleGap = Math.max(0, totalWait - unload - nextWork);
      if (idleGap > 0) parts.push(`Wait ${formatMinutes(idleGap)}`);
      pushLoadParts(next, parts, skipNextCheckIn, true);
      stops.push({
        tractor_unit_number: tractorSchedule.tractor_unit_number,
        terminal: cur.destination_terminal,
        role: 'Intermediate',
        start_min: arrive,
        end_min: stopEnd,
        wait_min: totalWait,
        breakdown: parts.length > 0 ? parts.join(' + ') : 'Turnaround (0m)'
      });
    } else {
      const endMin = cur.end_min != null ? cur.end_min : arrive;
      const totalWait = Math.max(0, endMin - arrive);
      const unload = Math.max(0, Number(cur.unload_min) || 0);
      const extraSvc = Math.max(0, totalWait - unload);
      if (extraSvc > 0) parts.push(`Service ${formatMinutes(extraSvc)}`);
      stops.push({
        tractor_unit_number: tractorSchedule.tractor_unit_number,
        terminal: cur.destination_terminal,
        role: 'Destination',
        start_min: arrive,
        end_min: endMin,
        wait_min: totalWait,
        breakdown: parts.length > 0 ? parts.join(' + ') : 'Arrival (0m)'
      });
    }
  }

  // Post-Trip Inspection (once per tractor after final leg)
  const lastLeg = legs[legs.length - 1];
  if (typeof lastLeg.post_trip_start_min === 'number' && typeof lastLeg.post_trip_end_min === 'number' && lastLeg.post_trip_end_min > lastLeg.post_trip_start_min) {
    stops.push({
      tractor_unit_number: tractorSchedule.tractor_unit_number,
      terminal: lastLeg.destination_terminal,
      role: 'Post-Trip',
      start_min: lastLeg.post_trip_start_min,
      end_min: lastLeg.post_trip_end_min,
      wait_min: lastLeg.post_trip_end_min - lastLeg.post_trip_start_min,
      breakdown: 'FMCSA Post-Trip Inspection (DVIR)'
    });
  }
  return stops;
}

export function evaluateManualRepositionPlan({ legs, tractorsInput, trailersInput, distanceLookup, settings = {} }) {
  if (!Array.isArray(legs) || legs.length === 0) {
    throw new Error('Add at least one repositioning leg first.');
  }
  const avgSpeedMph = Number(settings?.avg_speed_mph) > 0 ? Number(settings.avg_speed_mph) : DEFAULT_AVG_SPEED_MPH;
  const dayCabHardMaxMiles = Number(settings?.day_cab_hard_max_miles) > 0 ? Number(settings.day_cab_hard_max_miles) : DEFAULT_DAY_CAB_HARD_MAX_MILES;
  const dayCabHotelFeeUsd = readNonNegativeSetting(settings, 'day_cab_hotel_fee_usd', DEFAULT_DAY_CAB_HOTEL_FEE_USD);
  const shortRecoveryMiles = readNonNegativeSetting(settings, 'day_cab_short_recovery_miles', DEFAULT_DAY_CAB_SHORT_RECOVERY_MILES);
  const shortRecoveryRate = readNonNegativeSetting(settings, 'day_cab_short_recovery_rate_usd_per_mile', DEFAULT_DAY_CAB_SHORT_RECOVERY_RATE_USD_PER_MI);
  const dropHookMin = readNonNegativeSetting(settings, 'drop_hook_minutes', DEFAULT_DROP_HOOK_MINUTES);
  const trkStartLoc = new Map((tractorsInput || []).map((t) => [t.id, t.current_terminal]));
  const lastLegByTrk = new Map();
  let totalRecovery = 0;
  let recoveryCount = 0;
  let hotelCount = 0;
  const driverCpm = Number(settings?.driver_cpm_usd) >= 0 ? Number(settings.driver_cpm_usd) : 0.65;
  const dieselPrice = Number(settings?.diesel_price_usd_per_gal) >= 0 ? Number(settings.diesel_price_usd_per_gal) : 6.50;

  const tractorById = new Map((tractorsInput || []).map((t) => [t.id, t]));
  const trailerById = new Map((trailersInput || []).map((t) => [t.id, t]));
  const trkLoc = new Map((tractorsInput || []).map((t) => [t.id, t.current_terminal]));
  const trlLoc = new Map((trailersInput || []).map((t) => [t.id, t.current_terminal]));
  const repoPreTripMin = Math.round(readNonNegativeSetting(settings, 'pre_trip_minutes', 0));
  const repoPostTripMin = Math.round(readNonNegativeSetting(settings, 'post_trip_minutes', 0));
  const trkTime = new Map((tractorsInput || []).map((t) => [t.id, Math.max(0, Math.round(Number(t.available_at_min) || 0))]));
  const trlTime = new Map((trailersInput || []).map((t) => [t.id, 0]));
  const trkPreTripDone = new Set();
  const trkMiles = new Map();

  const trips = [];
  let totalDriver = 0;
  let totalFuel = 0;
  let totalHotel = 0;
  let totalMiles = 0;
  let makespan = 0;

  for (let i = 0; i < legs.length; i++) {
    const req = legs[i];
    const trkId = Number(req.tractor_unit_id);
    const trk = tractorById.get(trkId);
    if (!trk) throw new Error(`Leg ${i + 1}: Please select an available tractor.`);

    const trlId = req.trailer_unit_id ? Number(req.trailer_unit_id) : null;
    const trl = trlId ? trailerById.get(trlId) : null;
    if (req.trailer_unit_id && !trl) throw new Error(`Leg ${i + 1}: Selected trailer is unavailable.`);

    const origin = trkLoc.get(trkId);
    const dest = String(req.destination_terminal || '').trim();
    if (!dest) throw new Error(`Leg ${i + 1}: Please select a destination terminal.`);
    if (dest === origin) throw new Error(`Leg ${i + 1}: Destination (${dest}) must differ from ${trk.unit_number}'s current terminal (${origin}).`);
    if (trl && trlLoc.get(trlId) !== origin) {
      throw new Error(`Leg ${i + 1}: Trailer ${trl.unit_number} is at ${trlLoc.get(trlId)}, not at ${trk.unit_number}'s terminal (${origin}). Move the tractor there first.`);
    }

    const rawDist = distanceLookup(origin, dest);
    const miles = Number(typeof rawDist === 'object' && rawDist !== null ? rawDist.distance_miles : rawDist);
    if (!(miles > 0)) throw new Error(`Leg ${i + 1}: Missing verified road distance for ${origin} → ${dest}.`);

    const prevMiles = trkMiles.get(trkId) || 0;
    const cumMiles = round2(prevMiles + miles);
    if (!isDayCabRangeOk(trk, cumMiles, dayCabHardMaxMiles)) {
      throw new Error(`Leg ${i + 1}: ${trk.unit_number} (${trk.cab_type}) would reach ${cumMiles} mi, exceeding the ${dayCabHardMaxMiles} mi Day Cab hard limit. Use a Sleeper tractor.`);
    }
    const legHotelFee = 0;

    const legType = trl ? 'Empty' : 'Bobtail';
    const econ = calculateTripCost({
      weight_lbs: 0,
      empty_miles: miles,
      loaded_miles: 0,
      rate_per_lb_mile: 0,
      driver_cpm: driverCpm,
      diesel_price: dieselPrice,
      tractor_mpg: trk.mpg,
      trailer_fuel_bonus_pct: trl && trl.has_side_skirt ? (trl.skirt_fuel_bonus_pct || 0) : 0,
      revenue_override_usd: 0
    });
    const driveMin = resolveLegDriveMinutes(origin, dest, miles, settings);
    const rawReadyTrk = trkTime.get(trkId) || 0;
    let preTripStartMin = null;
    let preTripEndMin = null;
    let readyTrk = rawReadyTrk;
    if (!trkPreTripDone.has(trkId)) {
      trkPreTripDone.add(trkId);
      if (repoPreTripMin > 0) {
        preTripStartMin = rawReadyTrk;
        preTripEndMin = rawReadyTrk + repoPreTripMin;
        readyTrk = preTripEndMin;
      }
    }
    const readyTrl = trl ? (trlTime.get(trlId) || 0) : 0;
    const hookMin = trl ? Math.round(dropHookMin) : 0;
    const loadStartMin = Math.max(readyTrk, readyTrl);
    const startMin = loadStartMin + hookMin;
    const arriveMin = startMin + driveMin;

    trkLoc.set(trkId, dest);
    trkTime.set(trkId, arriveMin);
    trkMiles.set(trkId, cumMiles);
    if (trl) {
      trlLoc.set(trlId, dest);
      trlTime.set(trlId, arriveMin);
    }
    if (arriveMin > makespan) makespan = arriveMin;

    totalDriver = round2(totalDriver + econ.driver_cost_usd);
    totalFuel = round2(totalFuel + econ.fuel_cost_usd);
    totalHotel = round2(totalHotel + legHotelFee);
    totalMiles = round2(totalMiles + miles);

    trips.push({
      sequence_no: i + 1,
      leg_index: i,
      leg_type: legType,
      is_empty_reposition: true,
      tractor_unit_id: trk.id,
      tractor_unit_number: trk.unit_number,
      trailer_unit_id: trl ? trl.id : null,
      trailer_unit_number: trl ? trl.unit_number : null,
      origin_terminal: origin,
      destination_terminal: dest,
      empty_miles: round2(miles),
      loaded_miles: 0,
      weight_lbs: 0,
      volume_cuft: 0,
      pallet_count: 0,
      order_ids: [],
      pickup_ids: [],
      drive_min: driveMin,
      load_min: 0,
      unload_min: 0,
      drop_hook_min: hookMin,
      origin_wait_min: Math.max(0, startMin - readyTrk),
      dest_wait_min: 0,
      service_min: hookMin,
      pre_trip_start_min: preTripStartMin,
      pre_trip_end_min: preTripEndMin,
      load_start_min: loadStartMin,
      start_min: startMin,
      arrive_min: arriveMin,
      end_min: arriveMin,
      hotel_cost_usd: legHotelFee,
      cost_usd: round2(econ.driver_cost_usd + econ.fuel_cost_usd + legHotelFee),
      economics: econ
    });
    lastLegByTrk.set(trkId, trips.length - 1);
  }

  // Charge Day Cab driver recovery (<= 100 mi, capped at hotel fee) or overnight hotel (> 100 mi)
  // once per tractor that ends away from its starting terminal.
  for (const [trkId, lastIdx] of lastLegByTrk.entries()) {
    const trk = tractorById.get(trkId);
    const startLoc = trkStartLoc.get(trkId);
    const endLoc = trkLoc.get(trkId);
    if (!trk || trk.cab_type !== 'Day Cab' || !startLoc || !endLoc || startLoc === endLoc) continue;
    const rawRet = distanceLookup(endLoc, startLoc);
    const retMiles = Number(typeof rawRet === 'object' && rawRet !== null ? rawRet.distance_miles : rawRet);
    const rec = calcManualRepositionRecoveryCost(trk, retMiles, shortRecoveryMiles, shortRecoveryRate, dayCabHotelFeeUsd);
    if (rec.cost_usd > 0) {
      const leg = trips[lastIdx];
      if (rec.type === 'recovery') {
        totalRecovery = round2(totalRecovery + rec.cost_usd);
        recoveryCount++;
        leg.recovery_cost_usd = rec.cost_usd;
      } else {
        totalHotel = round2(totalHotel + rec.cost_usd);
        hotelCount++;
        leg.hotel_cost_usd = rec.cost_usd;
      }
      leg.cost_usd = round2(leg.cost_usd + rec.cost_usd);
    }
  }

  if (repoPostTripMin > 0) {
    const seenTrk = new Set();
    for (let k = trips.length - 1; k >= 0; k--) {
      const tid = trips[k].tractor_unit_id;
      if (seenTrk.has(tid)) continue;
      seenTrk.add(tid);
      const ptStart = trips[k].end_min;
      const ptEnd = ptStart + repoPostTripMin;
      trips[k].post_trip_start_min = ptStart;
      trips[k].post_trip_end_min = ptEnd;
      if (ptEnd > makespan) makespan = ptEnd;
    }
  }
  const totalCost = round2(totalDriver + totalFuel + totalHotel + totalRecovery);
  return {
    solver_status: 'Manual Reposition',
    algorithm_name: 'Manual Equipment Repositioning (Bobtail / Empty)',
    is_manual_reposition: true,
    iterations: 1,
    trips,
    total_miles: totalMiles,
    total_revenue_usd: 0,
    total_driver_cost_usd: totalDriver,
    total_fuel_cost_usd: totalFuel,
    day_cab_recovery_cost_usd: totalRecovery,
    day_cab_recovery_count: recoveryCount,
    day_cab_hotel_cost_usd: totalHotel,
    day_cab_hotel_count: hotelCount,
    total_cost_usd: totalCost,
    late_penalty_usd: 0,
    late_order_count: 0,
    total_late_min: 0,
    base_profit_usd: -totalCost,
    total_estimated_profit_usd: -totalCost,
    avg_speed_mph_used: avgSpeedMph,
    drop_hook_minutes_used: dropHookMin,
    makespan_min: makespan,
    order_schedules: [],
    recommended_rejects: []
  };
}
