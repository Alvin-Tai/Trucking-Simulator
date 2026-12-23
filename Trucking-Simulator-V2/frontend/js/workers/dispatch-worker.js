import { evaluateDispatchSequence, compareDispatchPlans } from '../services/engineService.js';

let cancelled = false;

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === 'CANCEL') {
    cancelled = true;
    return;
  }

  if (msg.type !== 'START') return;
  cancelled = false;

  const { jobId, orders, tractors, trailers, routeMap, settings, maxIterations = 80 } = msg;

  const distanceLookup = (orig, dest) => {
    if (orig === dest) return { distance_miles: 0, source_type: 'same_terminal' };
    const r = routeMap[`${orig}->${dest}`];
    if (!r) {
      throw new Error(`Missing verified highway distance for ${orig} -> ${dest}.`);
    }
    return r;
  };

  const resolveStatus = (plan, orderCount, wasImproved) => {
    if (plan.late_order_count > 0) return 'Best Found (With Late Orders)';
    if (orderCount === 1) return 'Optimal';
    return wasImproved ? 'Best Found' : 'Feasible';
  };

  try {
    const seq = orders.slice();
    let best = evaluateDispatchSequence({
      orders: seq,
      tractorsInput: tractors,
      trailersInput: trailers,
      distanceLookup,
      settings
    });
    best.iterations = 1;
    best.stopped_by_user = false;
    best.solver_status = resolveStatus(best, seq.length, false);

    self.postMessage({ type: 'PROGRESS', jobId, result: best });

    let improved = false;
    let iter = 1;

    // Pairwise swap local search prioritizing fewest late minutes, then highest profit
    outer: for (let i = 0; i < seq.length && iter < maxIterations; i++) {
      for (let j = i + 1; j < seq.length && iter < maxIterations; j++) {
        if (cancelled) {
          best.stopped_by_user = true;
          break outer;
        }
        const candSeq = seq.slice();
        [candSeq[i], candSeq[j]] = [candSeq[j], candSeq[i]];
        try {
          const cand = evaluateDispatchSequence({
            orders: candSeq,
            tractorsInput: tractors,
            trailersInput: trailers,
            distanceLookup,
            settings
          });
          iter++;
          if (compareDispatchPlans(cand, best) < 0) {
            best = cand;
            improved = true;
            best.solver_status = resolveStatus(best, seq.length, improved);
            [seq[i], seq[j]] = [seq[j], seq[i]];
            self.postMessage({ type: 'PROGRESS', jobId, result: { ...best, iterations: iter } });
          }
        } catch {
          iter++;
        }
        // Yield briefly to let CANCEL messages arrive on single-threaded workers
        if (iter % 4 === 0) {
          await new Promise((r) => setTimeout(r, 15));
        }
      }
    }

    best.solver_status = resolveStatus(best, seq.length, improved);
    best.iterations = iter;
    best.stopped_by_user = cancelled;

    self.postMessage({ type: 'DONE', jobId, result: best });
  } catch (err) {
    self.postMessage({ type: 'ERROR', jobId, error: err.message || String(err) });
  }
};
