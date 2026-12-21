import { evaluateDispatchSequence } from '../services/engineService.js';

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
    best.solver_status = seq.length === 1 ? 'Optimal' : 'Feasible';

    self.postMessage({ type: 'PROGRESS', jobId, result: best });

    let improved = false;
    let iter = 1;

    // Pairwise swap local search with cooperative cancellation checkpoints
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
          if (cand.total_estimated_profit_usd > best.total_estimated_profit_usd + 1e-6) {
            best = cand;
            best.solver_status = 'Best Found';
            improved = true;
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

    if (seq.length === 1) {
      best.solver_status = 'Optimal';
    } else if (improved) {
      best.solver_status = 'Best Found';
    }
    best.iterations = iter;
    best.stopped_by_user = cancelled;

    self.postMessage({ type: 'DONE', jobId, result: best });
  } catch (err) {
    self.postMessage({ type: 'ERROR', jobId, error: err.message || String(err) });
  }
};
