import {
  round2,
  calculateTripCost,
  isDedicatedOrder,
  effectiveMaxPayloadLbs,
  canTrailerFitBatch,
  assertOrdersFeasible,
  orderRevenue,
  readNonNegativeSetting,
  calcDayCabHotelFee,
  isDayCabRangeOk,
  DEFAULT_AVG_SPEED_MPH,
  DEFAULT_DAY_CAB_MAX_MILES,
  DEFAULT_DAY_CAB_HARD_MAX_MILES,
  DEFAULT_DAY_CAB_RETURN_HOME_THRESHOLD_MI,
  DEFAULT_DAY_CAB_HOTEL_FEE_USD,
  DEFAULT_TANKER_RATE_PER_LB_MILE
} from './costRules.js';

export function buildBatches(orders, trailers, allowMultiStop, tractors = null) {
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

export function chooseBestStopOrder(batch, distanceLookup) {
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

export function simulateBatchSequence({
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
export function buildPdpCandidate({ orders, tractorsInput, trailersInput, distanceLookup, settings }) {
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

