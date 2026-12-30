import { evaluateDispatchSequence } from '../services/engineService.js?v=6.2.12';

let cancelled = false;

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === 'CANCEL') {
    cancelled = true;
    return;
  }

  if (msg.type !== 'START') return;
  cancelled = false;

  const { jobId, orders, tractors, trailers, routeMap, settings, timeBudgetMs = 1500 } = msg;

  const distanceLookup = (orig, dest) => {
    if (orig === dest) return { distance_miles: 0, source_type: 'same_terminal' };
    const r = routeMap[`${orig}->${dest}`];
    if (!r) {
      throw new Error(`Missing verified highway distance for ${orig} -> ${dest}.`);
    }
    return r;
  };

  try {
    const best = evaluateDispatchSequence({
      orders: orders.slice(),
      tractorsInput: tractors,
      trailersInput: trailers,
      distanceLookup,
      settings,
      timeBudgetMs,
      shouldStop: () => cancelled,
      onProgress: (partial) => {
        self.postMessage({ type: 'PROGRESS', jobId, result: partial });
      }
    });

    best.stopped_by_user = cancelled || Boolean(best.stopped_by_user);
    self.postMessage({ type: 'DONE', jobId, result: best });
  } catch (err) {
    self.postMessage({ type: 'ERROR', jobId, error: err.message || String(err) });
  }
};
