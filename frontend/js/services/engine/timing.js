import {
  round2,
  readNonNegativeSetting,
  resolveLegDriveMinutes,
  calcDockMinutes,
  formatMinutes,
  calculateTripCost,
  calcManualRepositionRecoveryCost,
  isDayCabRangeOk,
  DEFAULT_AVG_SPEED_MPH,
  DEFAULT_DAY_CAB_HARD_MAX_MILES,
  DEFAULT_DAY_CAB_HOTEL_FEE_USD,
  DEFAULT_DAY_CAB_SHORT_RECOVERY_MILES,
  DEFAULT_DAY_CAB_SHORT_RECOVERY_RATE_USD_PER_MI,
  DEFAULT_LATE_PENALTY_USD,
  DEFAULT_BASE_DOCK_MINUTES,
  DEFAULT_MINUTES_PER_PALLET,
  DEFAULT_DROP_HOOK_MINUTES,
  DEFAULT_LIQUID_PUMP_RATE_GPM
} from './costRules.js';


export const TRAILER_COUPLING_CHECK_MIN = 5;
export const PRE_TRIP_SHIFT_RESET_MIN = 600; // 10h FMCSA off-duty reset

/**
 * V7.3.2 FMCSA 49 CFR §396.11/§396.13 pre-trip inspection check (strictly sim-time based):
 * - Same driver, same sim calendar day, <10h since last pre-trip, same trailer -> 0m (skip)
 * - Same driver, same sim calendar day, <10h since last pre-trip, swapped trailer -> 5m coupling check
 * - First run ever, new sim calendar day, >=10h gap, or different driver -> full pre_trip_minutes (e.g. 15m)
 */
export function resolveRequiredPreTripMin(tractor, { driverId = null, trailerId = null, startSimMin = null, fullPreTripMin = 15 } = {}) {
  const full = Math.max(0, Math.round(Number(fullPreTripMin) || 0));
  if (full === 0) return 0;
  if (!tractor || tractor.last_pre_trip_sim_min == null || startSimMin == null) return full;

  const lastMin = Number(tractor.last_pre_trip_sim_min);
  const nowMin = Number(startSimMin);
  if (!Number.isFinite(lastMin) || !Number.isFinite(nowMin) || nowMin < lastMin) return full;

  const lastDay = tractor.last_pre_trip_abs_day != null
    ? Number(tractor.last_pre_trip_abs_day)
    : Math.floor(lastMin / 1440);
  const nowDay = Math.floor(nowMin / 1440);
  if (nowDay !== lastDay) return full;
  if (nowMin - lastMin >= PRE_TRIP_SHIFT_RESET_MIN) return full;

  if (driverId != null && tractor.last_pre_trip_driver_id != null && Number(driverId) !== Number(tractor.last_pre_trip_driver_id)) {
    return full;
  }

  if (trailerId != null && tractor.last_pre_trip_trailer_id != null && Number(trailerId) !== Number(tractor.last_pre_trip_trailer_id)) {
    return Math.min(full, TRAILER_COUPLING_CHECK_MIN);
  }
  return 0;
}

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
  const tractorById = new Map((tractorsInput || []).map((trk) => [trk.id, trk]));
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
      const trkObj = tractorById.get(trkId);
      const simBaseMin = Number(settings?.current_sim_time_min ?? plan?.planned_at_min);
      const absStartMin = Number.isFinite(simBaseMin) ? (simBaseMin + rawStartTrk) : null;
      const reqPt = (trkObj && trkObj.last_pre_trip_sim_min != null && absStartMin != null)
        ? resolveRequiredPreTripMin(trkObj, {
            driverId: trip.driver_id ?? trkObj.assigned_driver_id ?? null,
            trailerId: trlId ?? null,
            startSimMin: absStartMin,
            fullPreTripMin: preTripMin,
          })
        : preTripMin;
      if (reqPt > 0) {
        preTripStartMin = rawStartTrk;
        preTripEndMin = rawStartTrk + reqPt;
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
    const gateQueuesMap = (settings && settings.terminal_queues && typeof settings.terminal_queues === 'object')
      ? settings.terminal_queues
      : null;
    const originGateQueueMin = (isLoadedLeg && !sameTerminalAfterUnload && gateQueuesMap)
      ? Math.max(0, Math.round(Number(trip.origin_gate_queue_min ?? gateQueuesMap[trip.origin_terminal] ?? 0) || 0))
      : 0;
    const loadDockBaseMin = isLoadedLeg && !sameTerminalAfterUnload && (loadPallets > 0 || loadGal > 0 || pickupIds.length > 0)
      ? Math.round(baseDockMin)
      : 0;
    const loadPalletMin = isLoadedLeg
      ? (isTankerLeg ? Math.ceil(loadGal / liquidPumpRateGpm) : Math.round(loadPallets * minPerPallet))
      : 0;
    const loadMin = isLoadedLeg ? (originGateQueueMin + loadDockBaseMin + loadPalletMin) : 0;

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
    const destGateQueueMin = (isLoadedLeg && gateQueuesMap)
      ? Math.max(0, Math.round(Number(trip.dest_gate_queue_min ?? gateQueuesMap[trip.destination_terminal] ?? 0) || 0))
      : 0;
    const unloadDockBaseMin = isLoadedLeg && (unloadPallets > 0 || unloadGal > 0 || dropIds.length > 0) ? Math.round(baseDockMin) : 0;
    const unloadPalletMin = isLoadedLeg
      ? (isTankerLeg ? Math.ceil(unloadGal / liquidPumpRateGpm) : Math.round(unloadPallets * minPerPallet))
      : 0;
    const unloadMin = isLoadedLeg ? (destGateQueueMin + unloadDockBaseMin + unloadPalletMin) : 0;

    const endMin = arriveMin + unloadMin + defaultServiceMin;
    const destWaitMin = unloadMin + defaultServiceMin;
    const serviceMin = loadMin + unloadMin + defaultServiceMin;

    trip.leg_index = i;
    trip.avg_speed_mph_used = (legMiles > 0 && driveMin > 0) ? round2(legMiles / (driveMin / 60)) : avgSpeedMph;
    trip.drive_min = driveMin;
    trip.load_min = loadMin;
    trip.origin_gate_queue_min = originGateQueueMin;
    trip.dest_gate_queue_min = destGateQueueMin;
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


export const JIT_ARRIVAL_BUFFER_MIN = 30;

/**
 * V7.3.4 Just-in-Time back-scheduling for leading Empty/Bobtail reposition legs:
 * If a tractor's first leg is empty reposition followed by a loaded pickup with idle wait > bufferMin,
 * shift the empty leg forward so the tractor arrives bufferMin before loading begins (no 9h yard wait).
 */
export function applyJitRepositionBackschedule(trips, bufferMin = JIT_ARRIVAL_BUFFER_MIN) {
  if (!Array.isArray(trips) || trips.length < 2) return 0;
  const buf = Math.max(0, Math.round(Number(bufferMin) || 0));
  const byTractor = new Map();
  for (const t of trips) {
    if (t?.tractor_unit_id == null) continue;
    if (!byTractor.has(t.tractor_unit_id)) byTractor.set(t.tractor_unit_id, []);
    byTractor.get(t.tractor_unit_id).push(t);
  }
  let shiftedCount = 0;
  for (const list of byTractor.values()) {
    list.sort((a, b) => Number(a.start_min ?? a.load_start_min ?? 0) - Number(b.start_min ?? b.load_start_min ?? 0));
    const first = list[0];
    const second = list[1];
    if (!first || !second) continue;
    const firstType = first.leg_type || (first.is_empty_reposition ? (first.trailer_unit_id != null ? 'Empty' : 'Bobtail') : 'Loaded');
    const secondType = second.leg_type || (second.is_empty_reposition ? (second.trailer_unit_id != null ? 'Empty' : 'Bobtail') : 'Loaded');
    if (firstType === 'Loaded' || secondType !== 'Loaded') continue;
    const firstEnd = Number(first.end_min ?? first.arrive_min);
    const secondStart = Number(second.load_start_min ?? second.start_min);
    if (!Number.isFinite(firstEnd) || !Number.isFinite(secondStart)) continue;
    const idleGap = secondStart - firstEnd;
    if (idleGap <= buf) continue;
    const shift = Math.round(idleGap - buf);
    for (const k of ['pre_trip_start_min', 'pre_trip_end_min', 'load_start_min', 'start_min', 'arrive_min', 'end_min']) {
      if (first[k] != null && Number.isFinite(Number(first[k]))) {
        first[k] = Number(first[k]) + shift;
      }
    }
    first.jit_shifted_min = (Number(first.jit_shifted_min) || 0) + shift;
    shiftedCount++;
  }
  return shiftedCount;
}
