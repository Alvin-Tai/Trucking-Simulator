/**
 * Pure JavaScript mirror of core/src/{cost.c, allocation.c, dispatch.c}.
 * Used automatically when wasm/trucking_core.wasm has not yet been compiled with emsdk.
 * Maintains identical formulas, constraints, and Feasible / Best Found / Optimal status labels.
 *
 * V1.0.2: Whenever a tractor must bobtail (deadhead without a trailer) from its current
 * terminal to a loaded trailer's origin terminal, emit a separate explicit Bobtail leg
 * (`is_empty_reposition: true`, `trailer_unit_id: null`) right before the loaded leg.
 */

export function calculateTripCost({
  weight_lbs,
  loaded_miles,
  empty_miles,
  rate_per_lb_mile,
  driver_cpm,
  diesel_price,
  tractor_mpg
}) {
  if (!(tractor_mpg > 0)) throw new Error('Tractor MPG must be greater than 0.');
  if (weight_lbs < 0 || loaded_miles < 0 || empty_miles < 0) {
    throw new Error('Weight and distances must be non-negative.');
  }
  if (rate_per_lb_mile < 0 || driver_cpm < 0 || diesel_price < 0) {
    throw new Error('Economic rates must be non-negative.');
  }
  const total_actual_miles = loaded_miles + empty_miles;
  const revenue_usd = weight_lbs * loaded_miles * rate_per_lb_mile;
  const driver_cost_usd = total_actual_miles * driver_cpm;
  const fuel_cost_usd = (total_actual_miles / tractor_mpg) * diesel_price;
  const estimated_profit_usd = revenue_usd - driver_cost_usd - fuel_cost_usd;

  return {
    total_actual_miles: round2(total_actual_miles),
    revenue_usd: round2(revenue_usd),
    driver_cost_usd: round2(driver_cost_usd),
    fuel_cost_usd: round2(fuel_cost_usd),
    estimated_profit_usd: round2(estimated_profit_usd)
  };
}

export function canLoadOrder(trailer, order) {
  if (!trailer || !order) return { ok: false, reason: 'Missing trailer or order.' };
  if (trailer.status !== 'Available') {
    return { ok: false, reason: `Trailer ${trailer.unit_number} status is ${trailer.status} (must be Available).` };
  }
  if (trailer.current_terminal !== order.origin_terminal) {
    return { ok: false, reason: `Trailer ${trailer.unit_number} is at ${trailer.current_terminal}, not ${order.origin_terminal}.` };
  }
  if (trailer.trailer_type !== order.required_trailer_type) {
    return { ok: false, reason: `Trailer type ${trailer.trailer_type} incompatible with ${order.required_trailer_type}.` };
  }
  if (trailer.used_weight_lbs + order.weight_lbs > trailer.max_payload_lbs + 1e-6) {
    return { ok: false, reason: `Exceeds max payload (${trailer.max_payload_lbs.toLocaleString()} lbs).` };
  }
  if (trailer.used_volume_cuft + order.volume_cuft > trailer.max_volume_cuft + 1e-6) {
    return { ok: false, reason: `Exceeds max volume (${trailer.max_volume_cuft.toLocaleString()} cu ft).` };
  }
  if (trailer.used_pallets + (order.pallet_count || 0) > trailer.max_pallets) {
    return { ok: false, reason: `Exceeds max pallet positions (${trailer.max_pallets}).` };
  }
  return { ok: true, reason: '' };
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
    // Pass 1: consolidate onto a trailer already carrying cargo to the exact same destination
    for (const trl of trailers) {
      const sameDest = allocations.some(
        (a) => a.trailer_unit_id === trl.id && a.destination_terminal === order.destination_terminal
      );
      if (!sameDest) continue;
      const check = canLoadOrder(trl, order);
      if (!check.ok) continue;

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

    // Pass 2: place onto any empty compatible trailer at origin
    if (!placed) {
      for (const trl of trailers) {
        if (trl.used_weight_lbs > 1e-6) continue;
        const check = canLoadOrder(trl, order);
        if (!check.ok) continue;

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

export function evaluateDispatchSequence({
  orders,
  tractorsInput,
  trailersInput,
  distanceLookup,
  settings
}) {
  const { allocations } = allocateOrders(orders, trailersInput);
  const tractors = tractorsInput.map((t) => ({ ...t }));
  const trailers = trailersInput.map((t) => ({ ...t }));

  const groups = new Map();
  for (const a of allocations) {
    if (!groups.has(a.trailer_unit_id)) {
      groups.set(a.trailer_unit_id, {
        trailer_unit_id: a.trailer_unit_id,
        trailer_unit_number: a.trailer_unit_number,
        origin_terminal: a.origin_terminal,
        destination_terminal: a.destination_terminal,
        weight_lbs: 0,
        volume_cuft: 0,
        pallet_count: 0,
        order_ids: []
      });
    }
    const g = groups.get(a.trailer_unit_id);
    g.weight_lbs += a.weight_lbs;
    g.volume_cuft += a.volume_cuft;
    g.pallet_count += a.pallet_count;
    g.order_ids.push(a.load_id);
  }

  const trips = [];
  let total_revenue_usd = 0;
  let total_driver_cost_usd = 0;
  let total_fuel_cost_usd = 0;
  let total_estimated_profit_usd = 0;

  let seq = 1;
  for (const grp of groups.values()) {
    const loadedInfo = distanceLookup(grp.origin_terminal, grp.destination_terminal);
    const loaded_miles = loadedInfo.distance_miles;

    let bestTractor = null;
    let bestEmpty = Infinity;
    let bestEmptyInfo = null;
    for (const trk of tractors) {
      if (trk.status !== 'Available') continue;
      const emptyInfo = distanceLookup(trk.current_terminal, grp.origin_terminal);
      if (emptyInfo.distance_miles < bestEmpty) {
        bestEmpty = emptyInfo.distance_miles;
        bestEmptyInfo = emptyInfo;
        bestTractor = trk;
      }
    }
    if (!bestTractor) {
      throw new Error(`No available tractor found to haul ${grp.trailer_unit_number} from ${grp.origin_terminal}.`);
    }

    const rate = settings.default_rate_per_lb_mile;
    const driver_cpm = settings.driver_cpm_usd;
    const diesel_price = settings.diesel_price_usd_per_gal;
    const mpg = bestTractor.mpg;

    // Emit explicit Bobtail leg when tractor must reposition empty to the trailer's origin terminal
    if (bestEmpty > 0 && bestTractor.current_terminal !== grp.origin_terminal) {
      const bobtailEcon = calculateTripCost({
        weight_lbs: 0,
        loaded_miles: 0,
        empty_miles: bestEmpty,
        rate_per_lb_mile: rate,
        driver_cpm,
        diesel_price,
        tractor_mpg: mpg
      });

      trips.push({
        sequence_no: seq++,
        is_empty_reposition: true,
        leg_type: 'Bobtail',
        tractor_unit_id: bestTractor.id,
        tractor_unit_number: bestTractor.unit_number,
        tractor_origin: bestTractor.current_terminal,
        trailer_unit_id: null,
        trailer_unit_number: null,
        origin_terminal: bestTractor.current_terminal,
        destination_terminal: grp.origin_terminal,
        empty_miles: round2(bestEmpty),
        loaded_miles: 0,
        distance_source: bestEmptyInfo?.source_type || 'preloaded_matrix',
        weight_lbs: 0,
        volume_cuft: 0,
        pallet_count: 0,
        order_ids: [],
        snapshot: {
          rate_used: rate,
          driver_cpm_used: driver_cpm,
          diesel_price_used: diesel_price,
          mpg_used: mpg
        },
        economics: bobtailEcon
      });

      total_revenue_usd += bobtailEcon.revenue_usd;
      total_driver_cost_usd += bobtailEcon.driver_cost_usd;
      total_fuel_cost_usd += bobtailEcon.fuel_cost_usd;
      total_estimated_profit_usd += bobtailEcon.estimated_profit_usd;

      // Tractor arrives bobtail at trailer origin terminal
      bestTractor.current_terminal = grp.origin_terminal;
    }

    // Emit the loaded leg
    const loadedEcon = calculateTripCost({
      weight_lbs: grp.weight_lbs,
      loaded_miles,
      empty_miles: 0,
      rate_per_lb_mile: rate,
      driver_cpm,
      diesel_price,
      tractor_mpg: mpg
    });

    trips.push({
      sequence_no: seq++,
      is_empty_reposition: false,
      leg_type: 'Loaded',
      tractor_unit_id: bestTractor.id,
      tractor_unit_number: bestTractor.unit_number,
      tractor_origin: bestTractor.current_terminal,
      trailer_unit_id: grp.trailer_unit_id,
      trailer_unit_number: grp.trailer_unit_number,
      origin_terminal: grp.origin_terminal,
      destination_terminal: grp.destination_terminal,
      empty_miles: 0,
      loaded_miles: round2(loaded_miles),
      distance_source: loadedInfo.source_type,
      weight_lbs: grp.weight_lbs,
      volume_cuft: grp.volume_cuft,
      pallet_count: grp.pallet_count,
      order_ids: grp.order_ids,
      snapshot: {
        rate_used: rate,
        driver_cpm_used: driver_cpm,
        diesel_price_used: diesel_price,
        mpg_used: mpg
      },
      economics: loadedEcon
    });

    total_revenue_usd += loadedEcon.revenue_usd;
    total_driver_cost_usd += loadedEcon.driver_cost_usd;
    total_fuel_cost_usd += loadedEcon.fuel_cost_usd;
    total_estimated_profit_usd += loadedEcon.estimated_profit_usd;

    // Move tractor and trailer to destination for subsequent trips
    bestTractor.current_terminal = grp.destination_terminal;
    const trlObj = trailers.find((x) => x.id === grp.trailer_unit_id);
    if (trlObj) trlObj.current_terminal = grp.destination_terminal;
  }

  return {
    solver_status: 'Feasible',
    algorithm_name: 'Greedy + Local Search (Swap)',
    allocations,
    trips,
    total_revenue_usd: round2(total_revenue_usd),
    total_driver_cost_usd: round2(total_driver_cost_usd),
    total_fuel_cost_usd: round2(total_fuel_cost_usd),
    total_estimated_profit_usd: round2(total_estimated_profit_usd)
  };
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
