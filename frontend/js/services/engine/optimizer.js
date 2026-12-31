import {
  round2,
  calculateTripCost,
  readNonNegativeSetting,
  findPhysicallyInfeasibleOrders,
  canTrailerFitBatch,
  isDayCabRangeOk,
  DEFAULT_DAY_CAB_HARD_MAX_MILES,
  DEFAULT_DAY_CAB_HOTEL_FEE_USD,
  DEFAULT_DAY_CAB_RETURN_HOME_THRESHOLD_MI
} from './costRules.js';
import {
  buildBatches,
  chooseBestStopOrder,
  simulateBatchSequence,
  buildPdpCandidate
} from './pdpSolver.js';
import {
  compareDispatchPlans,
  annotatePlanWithTiming
} from './timing.js';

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
    const ld = (a.late_order_count || 0) - (b.late_order_count || 0);
    if (ld !== 0) return ld;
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

