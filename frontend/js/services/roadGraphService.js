/**
 * V5.0.0 Offline Multi-State Directed Highway Graph & Dijkstra Routing Engine.
 * Supports ~15 mi directed segments (NB/SB, EB/WB), terminal logistics-hub
 * connectors, interstate border nodes, real rest areas, closed-road rerouting,
 * and backend truck position interpolation.
 */

import { getEffectiveEdgeSpeedInfo, getPredictedSpeedMultiplier } from './trafficService.js';

export const TRAFFIC_SPEED_MULTIPLIERS = {
  clear: 1.0,      // ~55 mph (green)
  slow: 0.65,      // ~36 mph (yellow)
  congested: 0.35  // ~19 mph (red)
};

const TRAFFIC_STATE_LABELS = {
  clear: 'Clear',
  slow: 'Slow',
  congested: 'Congested',
  closed: 'Closed'
};

export class RoadGraphService {
  constructor() {
    this.nodes = new Map();       // nodeId -> node
    this.edges = new Map();       // edgeId -> edge
    this.adj = new Map();         // nodeId -> [edge, ...]
    this.connectors = new Map();  // terminalCode -> connector
    this.borderNodes = new Set();
    this.restAreas = [];
    this.states = [];
  }

  /**
   * Load one or more state graphs into a single unified network.
   * Future states (e.g. NV, OR, AZ) join automatically via shared BORDER_* nodes.
   */
  loadFromStates(indexData = {}, stateDatas = [], restAreaDatas = []) {
    this.nodes.clear();
    this.edges.clear();
    this.adj.clear();
    this.connectors.clear();
    this.borderNodes = new Set(indexData.border_nodes || []);
    this.states = Array.isArray(indexData.states) ? [...indexData.states] : [];
    this.restAreas = [];

    for (const sd of stateDatas) {
      for (const n of sd.nodes || []) {
        this.nodes.set(n.id, { ...n });
        if (!this.adj.has(n.id)) this.adj.set(n.id, []);
        if (n.is_border) this.borderNodes.add(n.id);
      }
      for (const e of sd.edges || []) {
        const edge = { ...e };
        this.edges.set(edge.id, edge);
        if (!this.adj.has(edge.from)) this.adj.set(edge.from, []);
        this.adj.get(edge.from).push(edge);
      }
      for (const c of sd.terminal_connectors || []) {
        this.connectors.set(c.terminal_code, { ...c });
      }
    }

    for (const rd of restAreaDatas) {
      for (const ra of rd.rest_areas || []) {
        this.restAreas.push({ ...ra });
      }
    }
    return this;
  }

  getEdgeEffectiveSpeedMph(edge, edgeOverrides = null) {
    const ov = edgeOverrides?.get?.(edge.id) || edgeOverrides?.[edge.id] || null;
    if ((ov?.is_closed ?? edge.is_closed) || (ov?.weather_closed ?? edge.weather_closed) || (ov?.incident_closed ?? edge.incident_closed)) return 0;
    const base = Math.max(1, Number(edge.base_speed_mph || 55));
    const state = ov?.traffic_state || edge.traffic_state || 'clear';
    const explicitMult = ov?.speed_multiplier ?? edge.speed_multiplier;
    const mult = explicitMult != null && Number.isFinite(Number(explicitMult))
      ? Math.max(0.05, Number(explicitMult))
      : (TRAFFIC_SPEED_MULTIPLIERS[state] ?? 1.0);
    const workMult = Number(ov?.work_zone_multiplier ?? edge.work_zone_multiplier ?? 1.0);
    const wxMult = Number(ov?.weather_speed_mult ?? edge.weather_speed_mult ?? 1.0);
    const incMult = Number(ov?.incident_speed_mult ?? edge.incident_speed_mult ?? 1.0);
    const effInc = Number.isFinite(incMult) && incMult > 0 && incMult < 1.0 ? incMult : 1.0;
    const effMult = mult * (Number.isFinite(workMult) && workMult > 0 && workMult < 1.0 ? workMult : 1.0) * effInc;
    if (Number.isFinite(wxMult) && wxMult > 0 && wxMult < 1.0) {
      return Math.max(5, base * effMult * wxMult);
    }
    if (effInc < 1.0) {
      return Math.max(5, base * effMult);
    }
    if (Number.isFinite(workMult) && workMult > 0 && workMult < 1.0) {
      return Math.max(10, base * effMult);
    }
    return base * mult;
  }

  /**
   * Run Dijkstra between two terminal codes or node IDs.
   * @param {string} originCode - Terminal code (e.g. 'LA') or graph node ID.
   * @param {string} destCode - Terminal code (e.g. 'SAC') or graph node ID.
   * @param {{ mode?: 'distance' | 'time', edgeOverrides?: Map|Object }} options
   */
  findShortestPath(originCode, destCode, options = {}) {
    const mode = options.mode === 'time' ? 'time' : 'distance';
    const edgeOverrides = options.edgeOverrides || null;

    if (!originCode || !destCode) {
      throw new Error('Origin and destination are required.');
    }
    if (originCode === destCode) {
      return {
        origin: originCode,
        destination: destCode,
        mode,
        distance_miles: 0,
        travel_minutes: 0,
        edges: [],
        node_ids: [],
        highways: []
      };
    }

    const startConn = this.connectors.get(originCode) || null;
    const endConn = this.connectors.get(destCode) || null;
    const startNode = startConn ? startConn.entry_node : originCode;
    const endNode = endConn ? endConn.entry_node : destCode;

    if (!this.nodes.has(startNode)) throw new Error(`Unknown origin node/terminal: ${originCode}`);
    if (!this.nodes.has(endNode)) throw new Error(`Unknown destination node/terminal: ${destCode}`);

    const dist = new Map();
    const prevEdge = new Map();
    const visited = new Set();
    const pq = [{ node: startNode, cost: 0 }];
    dist.set(startNode, 0);

    while (pq.length > 0) {
      // Simple min-selection (graph is ~300 nodes -> < 1 ms)
      let bestIdx = 0;
      for (let i = 1; i < pq.length; i++) {
        if (pq[i].cost < pq[bestIdx].cost) bestIdx = i;
      }
      const { node, cost } = pq.splice(bestIdx, 1)[0];
      if (visited.has(node)) continue;
      visited.add(node);
      if (node === endNode) break;

      const outEdges = this.adj.get(node) || [];
      for (const e of outEdges) {
        if (visited.has(e.to)) continue;
        const speed = this.getEdgeEffectiveSpeedMph(e, edgeOverrides);
        if (speed <= 0) continue; // closed road
        const weight = mode === 'time' ? (e.length_mi / speed) * 60 : e.length_mi;
        const nextCost = cost + weight;
        if (nextCost < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nextCost);
          prevEdge.set(e.to, e);
          pq.push({ node: e.to, cost: nextCost });
        }
      }
    }

    if (!dist.has(endNode)) {
      throw new Error(`No open highway route found from ${originCode} to ${destCode}.`);
    }

    const edges = [];
    const nodeIds = [endNode];
    let cur = endNode;
    while (cur !== startNode) {
      const e = prevEdge.get(cur);
      edges.push(e);
      cur = e.from;
      nodeIds.push(cur);
    }
    edges.reverse();
    nodeIds.reverse();

    let totalMiles = (startConn?.distance_mi || 0) + (endConn?.distance_mi || 0);
    let totalMin =
      (startConn ? (startConn.distance_mi / (startConn.base_speed_mph || 30)) * 60 : 0) +
      (endConn ? (endConn.distance_mi / (endConn.base_speed_mph || 30)) * 60 : 0);
    const highways = [];
    for (const e of edges) {
      totalMiles += e.length_mi;
      const spd = this.getEdgeEffectiveSpeedMph(e, edgeOverrides);
      totalMin += (e.length_mi / spd) * 60;
      if (highways[highways.length - 1] !== e.highway) {
        highways.push(e.highway);
      }
    }

    return {
      origin: originCode,
      destination: destCode,
      mode,
      distance_miles: Math.round(totalMiles * 10) / 10,
      travel_minutes: Math.round(totalMin),
      edges,
      node_ids: nodeIds,
      highways,
      start_connector: startConn,
      end_connector: endConn
    };
  }

  /** Drop-in compatible helper matching RoutingService.getDistance(). */
  getDistance(originCode, destCode, options = {}) {
    const res = this.findShortestPath(originCode, destCode, options);
    return {
      distance_miles: res.distance_miles,
      travel_minutes: res.travel_minutes,
      highways: res.highways,
      source_type: 'offline_road_graph',
      confidence: 'Verified / Estimated'
    };
  }

  /**
   * Interpolate exact backend truck position along a computed path.
   * Ready for future live map markers, HOS rest area checks, and rerouting.
   */
  getPositionAlongPath(path, distanceTraveledMi) {
    if (!path || !Array.isArray(path.edges) || path.edges.length === 0) return null;
    const total = Number(path.distance_miles || 0);
    let rem = Math.max(0, Math.min(total, Number(distanceTraveledMi || 0)));

    const startMi = Number(path.start_connector?.distance_mi || 0);
    if (rem <= startMi && path.start_connector) {
      const f = startMi > 0 ? rem / startMi : 0;
      const [a, b] = path.start_connector.coords;
      return {
        edge_id: `CONN_${path.origin}`,
        highway: path.start_connector.label || 'Local Connector',
        direction: 'OUT',
        mile_offset: Math.round(rem * 10) / 10,
        lat: a[0] + (b[0] - a[0]) * f,
        lng: a[1] + (b[1] - a[1]) * f,
        traffic_state: 'clear',
        remaining_mi: Math.round((total - rem) * 10) / 10
      };
    }
    rem -= startMi;

    const endMi = Number(path.end_connector?.distance_mi || 0);
    for (const e of path.edges) {
      if (rem <= e.length_mi || (endMi <= 0 && e === path.edges[path.edges.length - 1])) {
        const clamped = Math.min(e.length_mi, Math.max(0, rem));
        const f = e.length_mi > 0 ? clamped / e.length_mi : 0;
        const [a, b] = e.coords;
        return {
          edge_id: e.id,
          highway: e.highway,
          direction: e.direction,
          mile_offset: Math.round(clamped * 10) / 10,
          lat: a[0] + (b[0] - a[0]) * f,
          lng: a[1] + (b[1] - a[1]) * f,
          traffic_state: e.traffic_state || 'clear',
          remaining_mi: Math.round(Math.max(0, total - Math.min(total, distanceTraveledMi)) * 10) / 10
        };
      }
      rem -= e.length_mi;
    }
    if (endMi > 0 && path.end_connector) {
      const clamped = Math.min(endMi, Math.max(0, rem));
      const f = endMi > 0 ? clamped / endMi : 1;
      const [a, b] = path.end_connector.coords;
      return {
        edge_id: `CONN_END_${path.destination}`,
        highway: path.end_connector.label || 'Local Connector',
        direction: 'IN',
        mile_offset: Math.round(clamped * 10) / 10,
        lat: a[0] + (b[0] - a[0]) * f,
        lng: a[1] + (b[1] - a[1]) * f,
        traffic_state: 'clear',
        remaining_mi: Math.round(Math.max(0, total - Math.min(total, distanceTraveledMi)) * 10) / 10
      };
    }
    return null;
  }

  /**
   * Recompute remaining driving minutes along a path using live edge speeds.
   * Falls back to 1.0x speed if an edge is temporarily closed.
   */
  estimateRemainingMinutes(path, distanceTraveledMi, edgeOverrides = null) {
    if (!path || !Array.isArray(path.edges) || path.edges.length === 0) return 0;
    const total = Number(path.distance_miles || 0);
    let rem = Math.max(0, Math.min(total, Number(distanceTraveledMi || 0)));
    let remainingMin = 0;

    const startMi = Number(path.start_connector?.distance_mi || 0);
    if (startMi > 0) {
      const startSpd = Math.max(1, Number(path.start_connector.base_speed_mph || 30));
      if (rem < startMi) {
        remainingMin += ((startMi - rem) / startSpd) * 60;
        rem = 0;
      } else {
        rem -= startMi;
      }
    }

    for (const e of path.edges) {
      const liveEdge = this.edges.get(e.id) || e;
      const len = Math.max(0, Number(liveEdge.length_mi || e.length_mi || 0));
      if (rem >= len) {
        rem -= len;
        continue;
      }
      const remEdgeMi = len - rem;
      rem = 0;
      const spd = this.getEdgeEffectiveSpeedMph(liveEdge, edgeOverrides) || Math.max(1, Number(liveEdge.base_speed_mph || 55) * 0.25);
      remainingMin += (remEdgeMi / spd) * 60;
    }

    const endMi = Number(path.end_connector?.distance_mi || 0);
    if (endMi > 0) {
      const endSpd = Math.max(1, Number(path.end_connector.base_speed_mph || 30));
      remainingMin += (endMi / endSpd) * 60;
    }

    return Math.round(remainingMin);
  }

  /**
   * Human-readable live road & traffic status for Active Dispatches -> By Tractor.
   */
  describeEdgePosition(path, distanceTraveledMi, edgeOverrides = null, terminalQueueMin = 0) {
    const pos = this.getPositionAlongPath(path, distanceTraveledMi);
    if (!pos) return null;
    if (String(pos.edge_id).startsWith('CONN_')) {
      const isEnd = String(pos.edge_id).startsWith('CONN_END_');
      const conn = isEnd ? path.end_connector : path.start_connector;
      const baseSpd = Math.round(Number(conn?.base_speed_mph || 30));
      const adjEdge = isEnd ? path.edges?.[path.edges.length - 1] : path.edges?.[0];
      const liveAdj = adjEdge ? (this.edges.get(adjEdge.id) || adjEdge) : null;
      const ovAdj = liveAdj && edgeOverrides ? (edgeOverrides.get?.(liveAdj.id) || edgeOverrides[liveAdj.id] || null) : null;
      const effAdj = liveAdj ? getEffectiveEdgeSpeedInfo(ovAdj ? { ...liveAdj, ...ovAdj } : liveAdj) : null;
      const queueSlow = isEnd && Number(terminalQueueMin) > 25 ? 0.5 : (isEnd && Number(terminalQueueMin) > 10 ? 0.72 : 1.0);
      const hwySlow = effAdj?.state === 'congested' ? 0.6 : (effAdj?.state === 'slow' ? 0.8 : 1.0);
      const mult = Math.min(queueSlow, hwySlow);
      const effSpd = Math.max(10, Math.round(baseSpd * mult));
      const stateLabel = mult <= 0.6 ? 'Congested' : (mult < 1.0 ? 'Slow' : 'Free Flow');
      const roleTag = isEnd ? `Approaching Terminal (${path.destination})` : `Local Access (Exiting ${path.origin})`;
      return {
        ...pos,
        traffic_state: stateLabel === 'Congested' ? 'congested' : (stateLabel === 'Slow' ? 'slow' : 'clear'),
        state_label: stateLabel,
        speed_mph: effSpd,
        text: `${roleTag} · ${pos.highway} · ${stateLabel} · ~${effSpd} mph`
      };
    }
    const liveEdge = this.edges.get(pos.edge_id);
    const ov = edgeOverrides?.get?.(pos.edge_id) || edgeOverrides?.[pos.edge_id] || null;
    const mergedEdge = liveEdge ? (ov ? { ...liveEdge, ...ov } : liveEdge) : null;
    const eff = getEffectiveEdgeSpeedInfo(mergedEdge);
    const isClosed = eff.isClosed;
    const state = isClosed ? 'closed' : eff.state;
    const stateLabel = isClosed ? 'Closed' : eff.label;
    const spd = eff.mph;
    const dir = pos.direction ? ` ${pos.direction}` : '';
    return {
      ...pos,
      traffic_state: state,
      state_label: stateLabel,
      speed_mph: spd,
      text: isClosed
        ? `${pos.highway}${dir} · Closed`
        : `${pos.highway}${dir} · ${stateLabel} · ~${spd} mph${liveEdge?.roadwork_type === 'lane_closure' ? ' · Construction' : ''}`
    };
  }

  /**
   * Build a lightweight { "ORIG->DEST": minutes } map using live Dijkstra (mode='time')
   * so the dispatch Web Worker can stay decoupled from the full graph geometry.
   */
  /**
   * V7.4.5 Time-Dependent Predictive ETA:
   * - Near-term segments (arriving <= nowSimTimeMin + liveHorizonMin) use LIVE edge speeds.
   * - Far-term segments blend into the predicted diurnal speed profile at the truck's
   *   estimated arrival time on that segment (preserving active long-term roadwork/weather).
   */
  estimatePathMinutesPredictive(path, departSimTimeMin = 0, nowSimTimeMin = 0, edgeOverrides = null, liveHorizonMin = 60) {
    if (!path || !Array.isArray(path.edges) || path.edges.length === 0) return 0;
    const nowMin = Math.max(0, Number(nowSimTimeMin) || 0);
    let cursorMin = Math.max(nowMin, Number(departSimTimeMin) || nowMin);
    let totalMin = 0;

    if (path.start_connector?.distance_mi > 0) {
      const m = (Number(path.start_connector.distance_mi) / Math.max(1, Number(path.start_connector.base_speed_mph || 30))) * 60;
      totalMin += m;
      cursorMin += m;
    }

    for (const e of path.edges) {
      const liveEdge = this.edges.get(e.id) || e;
      const len = Math.max(0, Number(liveEdge.length_mi || e.length_mi || 0));
      const baseSpd = Math.max(1, Number(liveEdge.base_speed_mph || 55));
      const isNear = (cursorMin - nowMin) < liveHorizonMin;
      let segSpd;
      if (isNear) {
        segSpd = this.getEdgeEffectiveSpeedMph(liveEdge, edgeOverrides) || Math.max(5, baseSpd * 0.25);
      } else {
        const predMult = getPredictedSpeedMultiplier(liveEdge, cursorMin);
        const ov = edgeOverrides?.get?.(liveEdge.id) || edgeOverrides?.[liveEdge.id] || null;
        const workMult = Number(ov?.work_zone_multiplier ?? liveEdge.work_zone_multiplier ?? 1.0);
        const wxMult = Number(ov?.weather_speed_mult ?? liveEdge.weather_speed_mult ?? 1.0);
        const effWork = (Number.isFinite(workMult) && workMult > 0 && workMult < 1.0) ? workMult : 1.0;
        const effWx = (Number.isFinite(wxMult) && wxMult > 0 && wxMult < 1.0) ? wxMult : 1.0;
        segSpd = Math.max(5, baseSpd * predMult * effWork * effWx);
      }
      const m = (len / segSpd) * 60;
      totalMin += m;
      cursorMin += m;
    }

    if (path.end_connector?.distance_mi > 0) {
      totalMin += (Number(path.end_connector.distance_mi) / Math.max(1, Number(path.end_connector.base_speed_mph || 30))) * 60;
    }
    return Math.round(totalMin);
  }

  buildLiveTravelMinutesMap(terminalCodes = null, edgeOverrides = null) {
    const codes = Array.isArray(terminalCodes) && terminalCodes.length > 0
      ? terminalCodes
      : Array.from(this.connectors.keys());
    const out = {};
    for (const orig of codes) {
      for (const dest of codes) {
        if (orig === dest) { out[`${orig}->${dest}`] = 0; continue; }
        try {
          const p = this.findShortestPath(orig, dest, { mode: 'time', edgeOverrides });
          out[`${orig}->${dest}`] = p.travel_minutes;
        } catch {
          // Leave absent; engine falls back to avg_speed_mph
        }
      }
    }
    return out;
  }
}
