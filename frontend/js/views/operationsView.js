import { TRAFFIC_COLORS, worseTrafficState, getTrafficSummary } from '../services/trafficService.js';
import {
  formatMinutes,
  buildTractorTerminalStops,
  evaluateManualRepositionPlan
} from '../services/engineService.js';
import {
  formatSimClock,
  formatDurationShort,
  getTractorLiveState,
  getOrderLiveState,
  buildSimDayOptions,
  simAbsMinFromDayHour,
  dayHourFromSimMin,
  canCancelActiveDispatch
} from '../services/clockService.js';

let leafletMap = null;
let trafficLayerGroup = null;
let trafficLegendEl = null;
let currentPlan = null;
let planOptions = [];
let selectedOptionIdx = 0;
let dispatchWorker = null;
let activeJobId = 0;
let opsMode = 'freight';

let lbFilterOrigin = '';
let lbFilterDest = '';
let lbFilterType = '';
let lbFilterTemp = '';
let lbSortBy = 'pickup'; // 'pickup' | 'revenue' | 'distance'

function getFilteredLoadBoardLoads(ctx) {
  const raw = ctx.repo.state.load_board?.loads || [];
  const filtered = raw.filter((l) => {
    if (lbFilterOrigin && l.origin_terminal !== lbFilterOrigin) return false;
    if (lbFilterDest && l.destination_terminal !== lbFilterDest) return false;
    if (lbFilterType && l.required_trailer_type !== lbFilterType) return false;
    if (lbFilterTemp && l.temp_mode !== lbFilterTemp) return false;
    return true;
  });
  filtered.sort((a, b) => {
    if (lbSortBy === 'revenue') return Number(b.revenue_usd || 0) - Number(a.revenue_usd || 0);
    if (lbSortBy === 'distance') return Number(a.road_distance_miles || 0) - Number(b.road_distance_miles || 0);
    return Number(a.earliest_pickup_min || 0) - Number(b.earliest_pickup_min || 0);
  });
  return filtered;
}

function buildLoadBoardRowsHtml(ctx) {
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const loads = getFilteredLoadBoardLoads(ctx);
  if (loads.length === 0) {
    return '<tr><td colspan="7" class="muted">No matching loads available right now. Adjust filters or wait for the next refresh.</td></tr>';
  }
  return loads.map((l) => {
    const isTanker = l.required_trailer_type === 'Tanker';
    const isReefer = l.required_trailer_type === 'Reefer';
    const isGrain = l.required_trailer_type === 'Grain';
    const typeBadge = isTanker
      ? `<span class="badge badge-info" style="font-size:11px;">Tanker · ${l.required_trailer_subtype || 'Food Grade'}</span>`
      : isReefer
        ? `<span class="badge badge-info" style="font-size:11px;">Reefer · ${l.temp_mode || 'Chilled'}</span>`
        : isGrain
          ? `<span class="badge badge-info" style="font-size:11px;">Grain Hopper</span>`
          : `<span class="badge badge-info" style="font-size:11px;">Dry Van</span>`;
    const classBadge = l.dedicated_only
      ? '<span class="badge badge-warn" style="font-size:11px;">Dedicated</span>'
      : '<span class="badge badge-ok" style="font-size:11px;">LTL</span>';
    const cargoTxt = isTanker
      ? `${Number(l.weight_lbs).toLocaleString()} lbs · ${Number(l.volume_gal || 0).toLocaleString()} gal`
      : isGrain
        ? `${Number(l.weight_lbs).toLocaleString()} lbs · ${Number(l.volume_cuft || 0).toLocaleString()} cu ft`
        : `${Number(l.weight_lbs).toLocaleString()} lbs · ${Number(l.volume_cuft || 0).toLocaleString()} cu ft · ${l.pallet_count} plt`;
    const pickupInMin = Math.max(0, Math.round(Number(l.earliest_pickup_min || 0) - nowSim));
    const pickupTxt = pickupInMin <= 0
      ? 'Ready Now'
      : (pickupInMin >= 60 ? `${Math.floor(pickupInMin / 60)}h ${pickupInMin % 60}m` : `${pickupInMin}m`);
    const expBadge = pickupInMin <= 30
      ? `<span class="badge badge-warn" style="font-size:11px;">${pickupTxt}</span>`
      : `<span class="muted" style="font-size:11px;">${pickupTxt}</span>`;
    const rpm = l.road_distance_miles > 0 ? (Number(l.revenue_usd || 0) / Number(l.road_distance_miles)).toFixed(2) : '0.00';
    return `
      <tr>
        <td>
          <strong>${l.commodity}</strong>${Array.isArray(l.market_tags) && l.market_tags.length ? ' ' + l.market_tags.map((t) => `<span class="market-tag">${t}</span>`).join(' ') : ''}
          <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px;">${typeBadge} ${classBadge}</div>
        </td>
        <td><strong>${l.origin_terminal} → ${l.destination_terminal}</strong><div class="muted" style="font-size:11px;">${l.road_distance_miles} mi</div></td>
        <td>${cargoTxt}<div class="muted" style="font-size:11px;">Value: $${Number(l.declared_value_usd || 0).toLocaleString()}</div></td>
        <td style="font-size:12px;">${formatSimClock(l.earliest_pickup_min)}<br/><span class="muted">Due ${formatSimClock(l.delivery_due_min)}</span></td>
        <td><strong>${formatUsd(l.revenue_usd)}</strong><div class="muted" style="font-size:11px;">$${rpm}/mi</div></td>
        <td>${expBadge}</td>
        <td><button type="button" class="btn btn-primary btn-sm accept-lb-btn" data-board-id="${l.board_id}">Accept Load</button></td>
      </tr>`;
  }).join('');
}

export function refreshLoadBoardPanel(container, ctx, forceRerender = false) {
  if (!container) return;
  const tbody = container.querySelector('#loadBoardTbody');
  if (!tbody) return;
  const totalCount = (ctx.repo.state.load_board?.loads || []).length;
  const countEl = container.querySelector('#loadBoardCount');
  if (countEl) countEl.textContent = String(totalCount);
  const nextRefillEl = container.querySelector('#loadBoardNextRefill');
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const nextRefill = Number(ctx.repo.state.load_board?.next_refill_min || nowSim);
  if (nextRefillEl) nextRefillEl.textContent = `${Math.max(0, Math.round(nextRefill - nowSim))}m`;
  const nowMinInt = String(Math.floor(nowSim));
  const idsSig = (ctx.repo.state.load_board?.loads || []).map((l) => l.board_id).join(',');
  if (forceRerender || tbody.dataset.lastIds !== idsSig || tbody.dataset.lastMin !== nowMinInt) {
    const scrollWrap = container.querySelector('#loadBoardScrollWrap');
    const prevScroll = scrollWrap ? scrollWrap.scrollTop : 0;
    tbody.innerHTML = buildLoadBoardRowsHtml(ctx);
    tbody.dataset.lastCount = String(totalCount);
    tbody.dataset.lastIds = idsSig;
    tbody.dataset.lastMin = nowMinInt;
    if (scrollWrap) scrollWrap.scrollTop = prevScroll;
  }
}

function buildLoadBoardCardHtml(ctx) {
  const total = (ctx.repo.state.load_board?.loads || []).length;
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const nextRefill = Number(ctx.repo.state.load_board?.next_refill_min || nowSim);
  const refillIn = Math.max(0, Math.round(nextRefill - nowSim));
  const termList = ctx.terminals || [];
  const origOpts = `<option value="">All Origins</option>` + termList.map((t) => `<option value="${t.code}" ${lbFilterOrigin === t.code ? 'selected' : ''}>${t.code}</option>`).join('');
  const destOpts = `<option value="">All Dest</option>` + termList.map((t) => `<option value="${t.code}" ${lbFilterDest === t.code ? 'selected' : ''}>${t.code}</option>`).join('');
  return `
    <div class="card" id="loadBoardCard">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
        <div>
          <h2 style="margin:0;">Load Board (<span id="loadBoardCount">${total}</span>)</h2>
          <span class="muted" style="font-size:12px;">Live California freight pool · Next refill in <strong id="loadBoardNextRefill">${refillIn}m</strong> · Unclaimed loads may disappear at any time as competitors book them.</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <select id="lbFilterOrigin" style="padding:4px 8px;font-size:12px;">${origOpts}</select>
          <select id="lbFilterDest" style="padding:4px 8px;font-size:12px;">${destOpts}</select>
          <select id="lbFilterType" style="padding:4px 8px;font-size:12px;">
            <option value="" ${lbFilterType === '' ? 'selected' : ''}>All Types</option>
            <option value="Dry Van" ${lbFilterType === 'Dry Van' ? 'selected' : ''}>Dry Van</option>
            <option value="Reefer" ${lbFilterType === 'Reefer' ? 'selected' : ''}>Reefer</option>
            <option value="Tanker" ${lbFilterType === 'Tanker' ? 'selected' : ''}>Tanker</option>
            <option value="Grain" ${lbFilterType === 'Grain' ? 'selected' : ''}>Grain</option>
          </select>
          <select id="lbFilterTemp" style="padding:4px 8px;font-size:12px;">
            <option value="" ${lbFilterTemp === '' ? 'selected' : ''}>All Temps</option>
            <option value="Ambient" ${lbFilterTemp === 'Ambient' ? 'selected' : ''}>Ambient</option>
            <option value="Chilled" ${lbFilterTemp === 'Chilled' ? 'selected' : ''}>Chilled</option>
            <option value="Frozen" ${lbFilterTemp === 'Frozen' ? 'selected' : ''}>Frozen</option>
          </select>
          <select id="lbSortBy" style="padding:4px 8px;font-size:12px;">
            <option value="pickup" ${lbSortBy === 'pickup' ? 'selected' : ''}>Sort: Soonest Pickup</option>
            <option value="revenue" ${lbSortBy === 'revenue' ? 'selected' : ''}>Sort: Revenue</option>
            <option value="distance" ${lbSortBy === 'distance' ? 'selected' : ''}>Sort: Shortest</option>
          </select>
        </div>
      </div>
      <div class="table-wrap" id="loadBoardScrollWrap" style="max-height:380px;overflow-y:auto;">
        <table>
          <thead><tr>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Commodity &amp; Class</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Route</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Cargo &amp; Value</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Pickup / Due</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Est. Pay</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Pickup In</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Action</th>
          </tr></thead>
          <tbody id="loadBoardTbody" data-last-count="${total}" data-last-ids="${(ctx.repo.state.load_board?.loads || []).map((l) => l.board_id).join(',')}" data-last-min="${Math.floor(nowSim)}">${buildLoadBoardRowsHtml(ctx)}</tbody>
        </table>
      </div>
    </div>
  `;
}
 // 'freight' | 'reposition' | 'active'
const activeCardViewMode = {}; // { [planCode]: 'tractor' | 'order' }
let repoLegs = []; // [{ tractor_unit_id, trailer_unit_id, destination_terminal }]
let currentRepoPlan = null;

function formatUsd(val) {
  const num = Number(val) || 0;
  return num < 0 ? `-$${Math.abs(num).toFixed(2)}` : `$${num.toFixed(2)}`;
}

function formatOrderWindowLabel(o) {
  if (o.pickup_at_min != null && o.delivery_due_min != null) {
    return `${formatSimClock(o.pickup_at_min)} → ${formatSimClock(o.delivery_due_min)}`;
  }
  if (o.delivery_due_min != null) {
    return `Now → ${formatSimClock(o.delivery_due_min)}`;
  }
  return `${Number(o.due_in_hours || 24)}h`;
}

function buildHourOptions(selectedHour) {
  let html = '';
  for (let h = 0; h < 24; h++) {
    const lbl = `${String(h).padStart(2, '0')}:00`;
    html += `<option value="${h}" ${h === selectedHour ? 'selected' : ''}>${lbl}</option>`;
  }
  return html;
}

function prepareRelativeOrdersForPlanner(openOrders, nowMin) {
  return (openOrders || []).map((o) => {
    const copy = { ...o };
    if (o.pickup_at_min != null && Number.isFinite(Number(o.pickup_at_min))) {
      copy.earliest_pickup_min = Math.max(0, Math.round(Number(o.pickup_at_min) - nowMin));
    }
    if (o.delivery_due_min != null && Number.isFinite(Number(o.delivery_due_min))) {
      copy.due_in_hours = Math.max(0.01, (Number(o.delivery_due_min) - nowMin) / 60);
    }
    return copy;
  });
}

export function clearOpsPreviews() {
  currentPlan = null;
  planOptions = [];
  selectedOptionIdx = 0;
  currentRepoPlan = null;
}

export function renderOperationsView(container, ctx) {
  const s = ctx.repo.state.settings;
  const openOrders = ctx.repo.state.freight_orders.filter((o) => o.status === 'Open');
  const termOpts = ctx.terminals.map((t) => `<option value="${t.code}">${t.code} — ${t.name}</option>`).join('');
  const nowSimMin = ctx.repo.state.sim_clock?.sim_time_min || 0;
  const baseCeilHourMin = Math.ceil(nowSimMin / 60) * 60;
  const defaultPickupMin = baseCeilHourMin + 60;
  const defaultDueMin = baseCeilHourMin + 24 * 60;
  const dayOptions = buildSimDayOptions(nowSimMin, 8);
  const pickupDH = dayHourFromSimMin(defaultPickupMin);
  const dueDH = dayHourFromSimMin(defaultDueMin);
  const pickupDayOptsHtml = dayOptions.map((d) => `<option value="${d.absDay}" ${d.absDay === pickupDH.absDay ? 'selected' : ''}>${d.label}</option>`).join('');
  const dueDayOptsHtml = dayOptions.map((d) => `<option value="${d.absDay}" ${d.absDay === dueDH.absDay ? 'selected' : ''}>${d.label}</option>`).join('');

  const orderRows = openOrders
    .map(
      (o) => `
      <tr>
        <td>
          <div style="display:flex;gap:4px;align-items:center;">
            <input type="text" class="order-loadid-input" data-id="${o.id}" value="${o.load_id.replace(/"/g, '&quot;')}" style="width:98px;padding:3px 6px;font-size:12px;" />
            <button type="button" class="btn btn-secondary btn-sm save-loadid-btn" data-id="${o.id}" style="padding:3px 6px;">Save</button>
          </div>
        </td>
        <td>${o.commodity}</td>
        <td>${o.origin_terminal} → ${o.destination_terminal} (${o.road_distance_miles} mi)</td>
        <td>${o.required_trailer_type === 'Tanker' ? `${o.weight_lbs.toLocaleString()} lbs · ${(o.volume_gal || 0).toLocaleString()} gal (${o.required_trailer_subtype || 'Food Grade'})` : o.required_trailer_type === 'Grain' ? `${o.weight_lbs.toLocaleString()} lbs · ${o.volume_cuft.toLocaleString()} cu ft · <span class="badge warn" style="font-size:0.7rem;">Dedicated</span>` : `${o.weight_lbs.toLocaleString()} lbs · ${o.volume_cuft.toLocaleString()} cu ft · ${o.pallet_count} plt${o.required_trailer_type === 'Reefer' ? ` · <span class="badge badge-info" style="font-size:0.7rem;">${o.temp_mode || 'Chilled'}</span>` : ''}${o.dedicated_only ? ' · <span class="badge warn" style="font-size:0.7rem;">Dedicated</span>' : ''}`}<div class="muted" style="font-size:11px;">Value: ${Number(o.declared_value_usd ?? 1000).toLocaleString()}</div></td>
        <td>${formatOrderWindowLabel(o)}</td>
        <td>${formatUsd(o.revenue_usd)}</td>
        <td><button class="btn ${o.source === 'load_board' ? 'btn-secondary' : 'btn-danger'} btn-sm delete-order-btn" data-id="${o.id}">${o.source === 'load_board' ? 'Return' : 'Delete'}</button></td>
      </tr>`
    )
    .join('');

  const planHtml = currentPlan
    ? renderPlanPanel(currentPlan, planOptions, selectedOptionIdx)
    : '<p class="muted">Add one or more open orders (with delivery deadlines), then click <strong>Run Dispatch Optimizer</strong>.</p>';

  const historyRows = ctx.repo.state.dispatch_history
    .slice(0, 10)
    .map(
      (p) => {
        const lateCount = p.late_order_count || 0;
        const statusBadge = lateCount > 0
          ? `<span class="badge badge-err">${p.solver_status}</span>`
          : `<span class="badge badge-info">${p.solver_status}</span>`;
        const lateText = lateCount > 0
          ? `<span style="color:var(--danger);font-weight:600;">${lateCount} (${formatMinutes(p.total_late_min || 0)})</span>`
          : '0';
        return `
      <tr>
        <td><strong>${p.plan_code}</strong></td>
        <td>${statusBadge}</td>
        <td>${p.trips.length}</td>
        <td>${lateText}</td>
        <td>${formatUsd(p.total_revenue_usd)}</td>
        <td>${formatUsd(p.total_driver_cost_usd)}</td>
        <td>${formatUsd(p.total_fuel_cost_usd)}</td>
        <td><strong>${formatUsd(p.total_estimated_profit_usd)}</strong></td>
      </tr>`;
      }
    )
    .join('');

  const activeCount = (ctx.repo.state.active_dispatches || []).length;
  const modeSwitcher = `
    <div class="ops-top-row">
      <div class="card" style="margin:0;">
        <h2 style="margin-top:0;">Lower 48 Map &amp; California Terminals</h2>
        <div id="opsMap" class="map-box"></div>
        <p class="muted" style="margin-top:8px;">Highway distances use the verified offline California 8-terminal highway network (straight-line fallback is strictly disabled). Effective speed: <strong>${s.avg_speed_mph || 45} mph</strong>.</p>
      </div>
      <div class="card ops-mode-panel" style="margin:0;">
        <span class="muted" style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;">Operations Mode</span>
        <button id="modeFreightBtn" class="btn ${opsMode === 'freight' ? 'btn-primary' : 'btn-secondary'}">Freight Dispatch</button>
        <button id="modeRepoBtn" class="btn ${opsMode === 'reposition' ? 'btn-primary' : 'btn-secondary'}">Equipment Repositioning</button>
        <button id="modeActiveBtn" class="btn ${opsMode === 'active' ? 'btn-primary' : 'btn-secondary'}">Active Dispatches (<span id="activeModeCount">${activeCount}</span>)</button>
      </div>
    </div>
  `;

  if (opsMode === 'reposition') {
    renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    return;
  }
  if (opsMode === 'active') {
    renderActiveDispatchesMode(container, ctx, modeSwitcher, historyRows);
    return;
  }

  container.innerHTML = `
    ${modeSwitcher}
    ${buildLoadBoardCardHtml(ctx)}
    <details class="card" id="manualCreateOrderDetails">
        <summary style="cursor:pointer;font-weight:700;font-size:16px;user-select:none;list-style-position:inside;">Create Freight Order (Manual)</summary>
        <div style="margin-top:12px;">
        <form id="orderForm">
          <div class="settings-group">
            <h3>1. Load &amp; Equipment</h3>
            <div class="settings-grid">
              <label class="field">Trailer Type
                <select name="required_trailer_type" id="orderTrailerType">
                  <option value="Dry Van">Dry Van</option>
                  <option value="Reefer">Reefer</option>
                  <option value="Tanker">Tanker</option>
                  <option value="Grain">Grain (Hopper)</option>
                </select>
              </label>
              <label class="field" id="tankerSubtypeField" style="display:none;">Tanker Subtype
                <select name="required_trailer_subtype"><option value="Food Grade">Food Grade</option></select>
              </label>
              <label class="field">Commodity
                <input name="commodity" value="General Dry Freight" required />
              </label>

            </div>
          </div>

          <div class="settings-group">
            <h3>2. Route <span id="orderRouteMilesHint" class="muted" style="font-weight:400;font-size:12px;margin-left:6px;"></span></h3>
            <div class="settings-grid">
              <label class="field">Origin Terminal
                <select name="origin_terminal">${termOpts}</select>
              </label>
              <label class="field">Destination Terminal
                <select name="destination_terminal">
                  ${ctx.terminals.map((t, idx) => `<option value="${t.code}" ${idx === 1 ? 'selected' : ''}>${t.code} — ${t.name}</option>`).join('')}
                </select>
              </label>
            </div>
          </div>

          <div class="settings-group">
            <h3>3. Cargo &amp; Requirements</h3>
            <div class="settings-grid">
              <label class="field">Weight (lbs)
                <input name="weight_lbs" type="number" min="1" value="20000" required />
              </label>
              <label class="field" id="dryVanVolField">Volume (cu ft)
                <input name="volume_cuft" type="number" min="1" value="1500" />
              </label>
              <label class="field" id="dryVanPalletField">Pallet Count (48x40)
                <input name="pallet_count" type="number" min="0" value="10" />
              </label>
              <label class="field" id="tankerVolField" style="display:none;">Volume (US gal)
                <input name="volume_gal" type="number" min="1" value="5000" />
              </label>
              <label class="field" id="reeferTempField" style="display:none;">Temperature Mode
                <select name="temp_mode">
                  <option value="Chilled">Chilled (36°F · full burn)</option>
                  <option value="Frozen">Frozen (0°F · full burn)</option>
                  <option value="Ambient">Ambient (55–65°F · light burn)</option>
                </select>
              </label>
              <label class="field">Cargo Value ($)
                <input name="declared_value_usd" type="number" min="0" step="100" value="1000" required />
              </label>
              <label class="field" id="dryVanConsolidationField" style="display:flex;align-items:center;gap:8px;padding-top:20px;cursor:pointer;">
                <input name="allow_consolidation" type="checkbox" checked style="width:auto;" />
                <span>Allow Consolidation (LTL / Multi-Stop)</span>
              </label>
            </div>
          </div>

          <div class="settings-group">
            <h3>4. Schedule / Time Window</h3>
            <div class="settings-grid">
              <div class="field">
                <span>Earliest Pickup</span>
                <div style="display:flex;gap:6px;">
                  <select name="pickup_day" id="pickupDaySel" style="flex:1.2;">${pickupDayOptsHtml}</select>
                  <select name="pickup_hour" id="pickupHourSel" style="flex:0.8;">${buildHourOptions(pickupDH.hour)}</select>
                </div>
              </div>
              <div class="field">
                <span>Delivery Due <span class="muted" style="font-weight:400;font-size:11px;">(Quick:
                  <button type="button" class="btn btn-secondary btn-sm due-quick-btn" data-add-hours="4" style="padding:1px 6px;font-size:11px;">+4h</button>
                  <button type="button" class="btn btn-secondary btn-sm due-quick-btn" data-add-hours="12" style="padding:1px 6px;font-size:11px;">+12h</button>
                  <button type="button" class="btn btn-secondary btn-sm due-quick-btn" data-add-hours="24" style="padding:1px 6px;font-size:11px;">+24h</button>
                  <button type="button" class="btn btn-secondary btn-sm due-quick-btn" data-add-hours="48" style="padding:1px 6px;font-size:11px;">+48h</button>)
                </span></span>
                <div style="display:flex;gap:6px;">
                  <select name="due_day" id="dueDaySel" style="flex:1.2;">${dueDayOptsHtml}</select>
                  <select name="due_hour" id="dueHourSel" style="flex:0.8;">${buildHourOptions(dueDH.hour)}</select>
                </div>
              </div>
              <div id="orderWindowHint" style="grid-column: 1 / -1; font-size:11px; min-height:14px;"></div>
            </div>
          </div>

          <div style="margin-top: 8px;">
            <button type="submit" id="addOrderSubmitBtn" class="btn btn-primary">Add Order (Rate $${s.default_rate_per_lb_mile}/lb/mi)</button>
          </div>
        </form>
        </div>
    </details>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <h2 style="margin:0;">Open Freight Orders (${openOrders.length})</h2>
        <div class="row-actions">
          <button id="runDispatchBtn" class="btn btn-primary" ${openOrders.length === 0 ? 'disabled' : ''}>Run Dispatch Optimizer</button>
          <button id="stopDispatchBtn" class="btn btn-secondary" disabled>Stop Optimization</button>
          <button id="commitPlanBtn" class="btn btn-primary" ${currentPlan ? '' : 'disabled'}>Start Dispatch</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Load ID</th><th>Commodity</th><th>Route (Road Miles)</th><th>Cargo</th><th>Time Window</th><th>Est. Revenue</th><th>Action</th></tr></thead>
          <tbody>${orderRows || '<tr><td colspan="7" class="muted">No open orders yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Dispatch Plan &amp; Time Schedule</h2>
      <div id="planContainer">${planHtml}</div>
    </div>

    <details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;user-select:none;">Completed Dispatch History (${ctx.repo.state.dispatch_history.length})</summary>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Plan</th><th>Solver Status</th><th>Legs</th><th>Late Orders</th><th>Revenue</th><th>Driver Cost</th><th>Fuel Cost</th><th>Est. Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="8" class="muted">No completed dispatches yet.</td></tr>'}</tbody>
        </table>
      </div>
    </details>
  `;

  initMap(container.querySelector('#opsMap'), ctx);

  const trailerTypeSel = container.querySelector('#orderTrailerType');
  const syncOrderTypeFields = () => {
    const val = trailerTypeSel?.value;
    const isTanker = val === 'Tanker';
    const isReefer = val === 'Reefer';
    const isGrain = val === 'Grain';
    const dvVol = container.querySelector('#dryVanVolField');
    const dvPlt = container.querySelector('#dryVanPalletField');
    const tkVol = container.querySelector('#tankerVolField');
    const tkSub = container.querySelector('#tankerSubtypeField');
    const rfTemp = container.querySelector('#reeferTempField');
    const dvCons = container.querySelector('#dryVanConsolidationField');
    const submitBtn = container.querySelector('#addOrderSubmitBtn');
    if (dvVol) dvVol.style.display = isTanker ? 'none' : '';
    if (dvPlt) dvPlt.style.display = (isTanker || isGrain) ? 'none' : '';
    if (dvCons) dvCons.style.display = (isTanker || isGrain) ? 'none' : 'flex';
    if (tkVol) tkVol.style.display = isTanker ? '' : 'none';
    if (tkSub) tkSub.style.display = isTanker ? '' : 'none';
    if (rfTemp) rfTemp.style.display = isReefer ? '' : 'none';
    if (submitBtn) {
      const r = isTanker
        ? (ctx.repo.state.settings.tanker_rate_per_lb_mile ?? 0.000155)
        : isReefer
          ? (ctx.repo.state.settings.reefer_rate_per_lb_mile ?? 0.000145)
          : isGrain
            ? (ctx.repo.state.settings.grain_rate_per_lb_mile ?? 0.000125)
            : ctx.repo.state.settings.default_rate_per_lb_mile;
      submitBtn.textContent = `Add Order (Rate ${r}/lb/mi)`;
    }
  };
  trailerTypeSel?.addEventListener('change', syncOrderTypeFields);
  syncOrderTypeFields();

  const updateWindowHint = () => {
    const hintEl = container.querySelector('#orderWindowHint');
    if (!hintEl) return;
    const form = container.querySelector('#orderForm');
    if (!form) return;
    const oCode = form.origin_terminal?.value;
    const dCode = form.destination_terminal?.value;
    const pkMin = simAbsMinFromDayHour(form.pickup_day?.value, form.pickup_hour?.value);
    const duMin = simAbsMinFromDayHour(form.due_day?.value, form.due_hour?.value);
    if (duMin <= pkMin) {
      hintEl.innerHTML = '<span style="color:var(--danger);">Delivery Due must be later than Earliest Pickup.</span>';
      return;
    }
    const curMin = ctx.repo.state.sim_clock?.sim_time_min || 0;
    const parts = [];
    if (pkMin - curMin > 360) {
      parts.push(`<span style="color:#f59e0b;">Pickup is ${formatDurationShort(pkMin - curMin)} away (will lock equipment early if dispatched now).</span>`);
    }
    if (oCode && dCode && oCode !== dCode) {
      try {
        const distInfo = ctx.routing.getDistance(oCode, dCode);
        const milesEl = container.querySelector('#orderRouteMilesHint');
        if (milesEl) milesEl.textContent = `· ${distInfo.distance_miles} mi highway`;
        const speed = Number(ctx.repo.state.settings.avg_speed_mph) || 45;
        const baseDock = Number(ctx.repo.state.settings.base_dock_minutes ?? 15);
        const preTrip = Number(ctx.repo.state.settings.pre_trip_minutes ?? 15);
        const estMin = Math.round((distInfo.distance_miles / speed) * 60) + baseDock * 2 + preTrip;
        if (pkMin + estMin > duMin) {
          parts.push(`<span style="color:#f59e0b;">Est. min transit ${formatDurationShort(estMin)} exceeds window — likely late.</span>`);
        }
      } catch {
        // ignore missing pair while selecting
      }
    }
    hintEl.innerHTML = parts.join(' ');
  };
  ['#pickupDaySel', '#pickupHourSel', '#dueDaySel', '#dueHourSel'].forEach((sel) => {
    container.querySelector(sel)?.addEventListener('change', updateWindowHint);
  });
  container.querySelector('#orderForm select[name="origin_terminal"]')?.addEventListener('change', updateWindowHint);
  container.querySelector('#orderForm select[name="destination_terminal"]')?.addEventListener('change', updateWindowHint);
  container.querySelectorAll('.due-quick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const addH = Number(btn.dataset.addHours) || 24;
      const pkMin = simAbsMinFromDayHour(container.querySelector('#pickupDaySel')?.value, container.querySelector('#pickupHourSel')?.value);
      const targetMin = pkMin + addH * 60;
      const dh = dayHourFromSimMin(targetMin);
      const dueDayEl = container.querySelector('#dueDaySel');
      const dueHourEl = container.querySelector('#dueHourSel');
      if (dueDayEl && [...dueDayEl.options].some((opt) => Number(opt.value) === dh.absDay)) {
        dueDayEl.value = String(dh.absDay);
      }
      if (dueHourEl) dueHourEl.value = String(dh.hour);
      updateWindowHint();
    });
  });
  updateWindowHint();

  container.querySelector('#orderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const origin = String(fd.get('origin_terminal'));
    const dest = String(fd.get('destination_terminal'));
    const weight = Number(fd.get('weight_lbs'));
    const pickupAtMin = simAbsMinFromDayHour(fd.get('pickup_day'), fd.get('pickup_hour'));
    const deliveryDueMin = simAbsMinFromDayHour(fd.get('due_day'), fd.get('due_hour'));
    if (deliveryDueMin <= pickupAtMin) {
      ctx.showBanner('Delivery Due must be later than Earliest Pickup.', 'error');
      return;
    }
    const curNowMin = ctx.repo.state.sim_clock?.sim_time_min || 0;
    const dueInHours = Math.max(0.5, Math.round(((deliveryDueMin - curNowMin) / 60) * 100) / 100);
    const reqType = String(fd.get('required_trailer_type'));
    const isTanker = reqType === 'Tanker';
    const isReefer = reqType === 'Reefer';
    const isGrain = reqType === 'Grain';
    try {
      const distInfo = ctx.routing.getDistance(origin, dest);
      const rate = isTanker
        ? (ctx.repo.state.settings.tanker_rate_per_lb_mile ?? 0.000155)
        : isReefer
          ? (ctx.repo.state.settings.reefer_rate_per_lb_mile ?? 0.000145)
          : isGrain
            ? (ctx.repo.state.settings.grain_rate_per_lb_mile ?? 0.000125)
            : ctx.repo.state.settings.default_rate_per_lb_mile;
      const revenue = Math.round((weight * distInfo.distance_miles * rate + Number.EPSILON) * 100) / 100;
      const rawDeclared = Number(fd.get('declared_value_usd'));
      const ord = ctx.repo.addOrder({
        load_id: '',
        declared_value_usd: Number.isFinite(rawDeclared) && rawDeclared >= 0 ? rawDeclared : 1000,
        commodity: String(fd.get('commodity') || ''),
        origin_terminal: origin,
        destination_terminal: dest,
        weight_lbs: weight,
        volume_cuft: isTanker ? 0 : Number(fd.get('volume_cuft')),
        volume_gal: isTanker ? Number(fd.get('volume_gal')) : null,
        pallet_count: (isTanker || isGrain) ? 0 : Number(fd.get('pallet_count')),
        due_in_hours: dueInHours,
        pickup_at_min: pickupAtMin,
        delivery_due_min: deliveryDueMin,
        required_trailer_type: reqType,
        required_trailer_subtype: isTanker ? String(fd.get('required_trailer_subtype') || 'Food Grade') : null,
        temp_mode: isReefer ? String(fd.get('temp_mode') || 'Chilled') : null,
        dedicated_only: (isTanker || isGrain) ? true : !fd.get('allow_consolidation'),
        road_distance_miles: distInfo.distance_miles,
        rate_per_lb_mile: rate,
        revenue_usd: revenue
      });
      ctx.showBanner(`Added ${ord.load_id}: ${origin} → ${dest} (${distInfo.distance_miles} mi, ${formatSimClock(pickupAtMin)} → ${formatSimClock(deliveryDueMin)}, ${formatUsd(revenue)}).`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
  });

  // Load Board filter & accept handlers
  const bindLbFilter = (selId, setter) => {
    container.querySelector(selId)?.addEventListener('change', (e) => {
      setter(e.target.value);
      refreshLoadBoardPanel(container, ctx, true);
    });
  };
  bindLbFilter('#lbFilterOrigin', (v) => { lbFilterOrigin = v; });
  bindLbFilter('#lbFilterDest', (v) => { lbFilterDest = v; });
  bindLbFilter('#lbFilterType', (v) => { lbFilterType = v; });
  bindLbFilter('#lbFilterTemp', (v) => { lbFilterTemp = v; });
  bindLbFilter('#lbSortBy', (v) => { lbSortBy = v || 'expires'; });

  container.querySelector('#loadBoardTbody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.accept-lb-btn');
    if (!btn) return;
    const boardId = btn.dataset.boardId;
    try {
      const ord = ctx.repo.acceptLoadBoardOffer(boardId);
      ctx.showBanner(`Accepted ${ord.load_id}: ${ord.commodity} (${ord.origin_terminal} → ${ord.destination_terminal}, ${formatUsd(ord.revenue_usd)}). Added to Open Freight Orders.`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
      refreshLoadBoardPanel(container, ctx, true);
    }
  });

  container.querySelectorAll('.save-loadid-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const input = container.querySelector(`.order-loadid-input[data-id="${id}"]`);
      try {
        const oldVal = (ctx.repo.state.freight_orders.find((o) => o.id === id) || {}).load_id;
        const ord = ctx.repo.updateOrderLoadId(id, input?.value || '');
        if (currentPlan && oldVal && oldVal !== ord.load_id) {
          clearOpsPreviews();
        }
        ctx.showBanner(`Updated Load ID to "${ord.load_id}".`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.delete-order-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      try {
        const removed = ctx.repo.deleteOrder(id);
        if (currentPlan) {
          const referencesOrder = currentPlan.allocations?.some((a) => a.load_id === removed.load_id);
          if (referencesOrder) currentPlan = null;
        }
        if (removed.returned_to_board) {
          ctx.showBanner(`Returned ${removed.load_id} (${removed.commodity}) to the Load Board.`, 'info');
        } else if (removed.return_reason === 'expired') {
          ctx.showBanner(`Removed ${removed.load_id} — pickup or delivery window already expired, so it was not re-listed.`, 'warning');
        } else {
          ctx.showBanner(`Deleted open order ${removed.load_id}.`, 'success');
        }
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  const runBtn = container.querySelector('#runDispatchBtn');
  container.querySelector('#modeFreightBtn')?.addEventListener('click', () => {
    opsMode = 'freight';
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeRepoBtn')?.addEventListener('click', () => {
    opsMode = 'reposition';
    if (repoLegs.length === 0) {
      const firstTrk = ctx.repo.state.equipment_units.find((u) => u.category === 'tractor' && u.status === 'Available');
      const altTerm = ctx.terminals.find((t) => t.code !== firstTrk?.current_terminal)?.code || ctx.terminals[0]?.code || 'SD';
      repoLegs = [{ tractor_unit_id: firstTrk?.id || '', trailer_unit_id: '', destination_terminal: altTerm }];
    }
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeActiveBtn')?.addEventListener('click', () => {
    opsMode = 'active';
    renderOperationsView(container, ctx);
  });

  const stopBtn = container.querySelector('#stopDispatchBtn');
  const commitBtn = container.querySelector('#commitPlanBtn');

  runBtn?.addEventListener('click', () => {
    const tractors = ctx.repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
    const trailers = ctx.repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.status === 'Available');
    const routeMap = Object.fromEntries(ctx.routing.map.entries());
    const plannedAtMin = ctx.repo.state.sim_clock?.sim_time_min || 0;
    const relOrders = prepareRelativeOrdersForPlanner(openOrders, plannedAtMin);

    if (dispatchWorker) dispatchWorker.terminate();
    dispatchWorker = new Worker('js/workers/dispatch-worker.js?v=6.0.0', { type: 'module' });
    const jobId = ++activeJobId;
    stopBtn.disabled = false;

    dispatchWorker.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.jobId !== jobId) return;
      if (msg.type === 'PROGRESS' || msg.type === 'DONE') {
        planOptions = (Array.isArray(msg.result?.alternative_plans) && msg.result.alternative_plans.length > 0
          ? msg.result.alternative_plans
          : [msg.result]).map((opt) => ({ ...opt, planned_at_min: plannedAtMin }));
        selectedOptionIdx = 0;
        currentPlan = planOptions[0];
        const planBox = container.querySelector('#planContainer');
        planBox.innerHTML = renderPlanPanel(currentPlan, planOptions, selectedOptionIdx);
        bindOptionCards(planBox);
        commitBtn.disabled = false;
        if (msg.type === 'DONE') {
          stopBtn.disabled = true;
          const lateSuffix = currentPlan.late_order_count > 0
            ? `, ${currentPlan.late_order_count} LATE (${formatMinutes(currentPlan.total_late_min)})`
            : ', all On Time';
          ctx.showBanner(
            `Dispatch finished: ${currentPlan.solver_status} (${currentPlan.iterations} iterations, profit ${formatUsd(currentPlan.total_estimated_profit_usd)}${lateSuffix}).`,
            currentPlan.late_order_count > 0 ? 'warn' : 'success'
          );
        }
      } else if (msg.type === 'ERROR') {
        stopBtn.disabled = true;
        ctx.showBanner(`Dispatch blocked: ${msg.error}`, 'error');
      }
    };

    dispatchWorker.postMessage({
      type: 'START',
      jobId,
      orders: relOrders,
      tractors,
      trailers,
      routeMap,
      settings: {
        ...ctx.repo.state.settings,
        live_travel_minutes_map: ctx.roadGraph
          ? ctx.roadGraph.buildLiveTravelMinutesMap((ctx.terminals || []).map((t) => t.code))
          : null
      },
      maxIterations: 80
    });
  });

  stopBtn?.addEventListener('click', () => {
    if (dispatchWorker) {
      dispatchWorker.postMessage({ type: 'CANCEL' });
      stopBtn.disabled = true;
    }
  });

  const bindOptionCards = (planBox) => {
    if (!planBox) return;
    planBox.querySelectorAll('[data-option-idx]').forEach((card) => {
      card.addEventListener('click', () => {
        const idx = Number(card.dataset.optionIdx);
        if (!Number.isFinite(idx) || !planOptions[idx]) return;
        selectedOptionIdx = idx;
        currentPlan = planOptions[idx];
        planBox.innerHTML = renderPlanPanel(currentPlan, planOptions, selectedOptionIdx);
        bindOptionCards(planBox);
      });
    });
  };
  bindOptionCards(container.querySelector('#planContainer'));

  commitBtn?.addEventListener('click', () => {
    if (!currentPlan) return;
    const nowMin = ctx.repo.syncClock().sim_time_min;
    const planLoadIds = new Set();
    for (const tr of currentPlan.trips || []) {
      for (const lid of tr.order_ids || []) planLoadIds.add(lid);
      for (const pid of tr.pickup_ids || []) planLoadIds.add(pid);
    }
    const planOrders = ctx.repo.state.freight_orders.filter((o) => planLoadIds.has(o.load_id));
    const overdueOrders = planOrders.filter((o) => o.delivery_due_min != null && nowMin > o.delivery_due_min);
    const farOrders = planOrders.filter((o) => o.pickup_at_min != null && (o.pickup_at_min - nowMin) > 360);
    const driftMin = currentPlan.planned_at_min != null ? Math.max(0, nowMin - currentPlan.planned_at_min) : 0;

    if (overdueOrders.length > 0) {
      const ok = window.confirm(
        `Warning: ${overdueOrders.map((o) => o.load_id).join(', ')} is already past Delivery Due at ${formatSimClock(nowMin)}.\nDispatch anyway?`
      );
      if (!ok) return;
    } else if (driftMin >= 15) {
      const wouldBeLate = (currentPlan.order_schedules || []).some((os) => {
        const origOrd = planOrders.find((o) => o.load_id === os.load_id);
        if (!origOrd || origOrd.delivery_due_min == null || os.delivery_min == null) return false;
        const origLate = os.on_time === false;
        const newEta = nowMin + os.delivery_min;
        return !origLate && newEta > origOrd.delivery_due_min;
      });
      if (wouldBeLate) {
        const ok = window.confirm(
          `${formatDurationShort(driftMin)} has passed since this plan was generated (${formatSimClock(currentPlan.planned_at_min)} → ${formatSimClock(nowMin)}). Dispatching now may cause late deliveries.\nClick OK to dispatch anyway, or Cancel to re-optimize.`
        );
        if (!ok) return;
      }
    }
    if (farOrders.length > 0) {
      const maxWait = Math.max(...farOrders.map((o) => o.pickup_at_min - nowMin));
      const ok = window.confirm(
        `Earliest pickup for ${farOrders.map((o) => o.load_id).join(', ')} is in ${formatDurationShort(maxWait)}.\nStarting dispatch now will lock the assigned tractor(s) and trailer(s) early. Continue?`
      );
      if (!ok) return;
    }
    try {
      const started = ctx.repo.startDispatch(currentPlan);
      currentPlan = null;
      planOptions = [];
      selectedOptionIdx = 0;
      opsMode = 'active';
      ctx.showBanner(`Started ${started.plan_code} at ${formatSimClock(started.started_at_min)}. Assigned units are now In Transit.`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
  });
}

function renderPlanPanel(plan, options = [], activeIdx = 0) {
  const lateCount = plan.late_order_count || 0;
  const orderSchedules = plan.order_schedules || [];
  const tractorSchedules = plan.tractor_schedules || [];
  const baseMin = plan.planned_at_min != null && Number.isFinite(Number(plan.planned_at_min))
    ? Number(plan.planned_at_min)
    : null;
  const fmtPlanTime = (relMin) => {
    if (relMin == null || !Number.isFinite(Number(relMin))) return '—';
    return baseMin != null ? formatSimClock(baseMin + Number(relMin)) : formatMinutes(relMin);
  };
  const plannedAtBadge = baseMin != null
    ? `<span class="badge badge-info" style="margin-left:6px;">Planned at ${formatSimClock(baseMin)}</span>`
    : '';

  // Table 1: Order-Centric Schedule
  const orderScheduleRows = orderSchedules
    .map((os) => {
      const isLate = !os.on_time && os.status === 'Late';
      const rowStyle = isLate ? 'background:rgba(239,68,68,0.09);' : '';
      const statusBadge = isLate
        ? `<span class="badge badge-err">Late (+${formatMinutes(os.late_min)})</span>`
        : os.status === 'On Time'
          ? '<span class="badge badge-ok">On Time</span>'
          : '<span class="badge badge-warn">Unassigned</span>';
      const slackStyle = isLate ? 'color:var(--danger);font-weight:700;' : 'color:var(--success);';
      const slackLabel = os.slack_min != null ? formatMinutes(os.slack_min) : '—';
      const deadlineLabel = fmtPlanTime(os.deadline_min);

      if (!os.legs || os.legs.length === 0) {
        return `
        <tr style="${rowStyle}">
          <td><strong>${os.load_id}</strong></td>
          <td>${os.origin_terminal} → ${os.destination_terminal}</td>
          <td>—</td><td>—</td><td>—</td>
          <td>${deadlineLabel}</td>
          <td>—</td>
          <td>${statusBadge}</td>
        </tr>`;
      }

      return os.legs
        .map((leg, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === os.legs.length - 1;
          return `
          <tr style="${rowStyle}">
            <td>${isFirst ? `<strong>${os.load_id}</strong>` : '<span class="muted">↳</span>'}</td>
            <td>${leg.origin_terminal} → ${leg.destination_terminal} <span class="muted">(${leg.distance_mi} mi)</span></td>
            <td>${leg.tractor_unit_number}</td>
            <td>${leg.trailer_unit_number || '—'}</td>
            <td>${fmtPlanTime(isFirst && leg.load_start_min != null ? leg.load_start_min : leg.start_min)} → ${fmtPlanTime(leg.end_min)}</td>
            <td>${isLast ? deadlineLabel : '<span class="muted">In transit</span>'}</td>
            <td style="${isLast ? slackStyle : ''}">${isLast ? slackLabel : '—'}</td>
            <td>${isLast ? statusBadge : '<span class="muted">Transit</span>'}</td>
          </tr>`;
        })
        .join('');
    })
    .join('');

  // Table 2: Tractor-Centric Movement Schedule
  const tractorScheduleRows = tractorSchedules
    .map((ts) => {
      return ts.legs
        .map((leg, idx) => {
          const isFirst = idx === 0;
          const typeBadge = leg.leg_type === 'Bobtail'
            ? '<span class="badge badge-warn">Bobtail</span>'
            : leg.leg_type === 'Empty'
              ? '<span class="badge badge-warn">Empty</span>'
              : '<span class="badge badge-info">Loaded</span>';
          const orderLabel = leg.carried_order_ids && leg.carried_order_ids.length > 0
            ? leg.carried_order_ids.join(', ')
            : '—';
          const profitVal = leg.economics?.estimated_profit_usd || 0;
          const profitColor = profitVal < 0 ? 'color:var(--danger);' : '';
          return `
          <tr>
            <td>${isFirst ? `<strong>${ts.tractor_unit_number}</strong>` : '<span class="muted">↳</span>'}</td>
            <td>${leg.origin_terminal} → ${leg.destination_terminal}</td>
            <td>${typeBadge}</td>
            <td>${leg.trailer_unit_number || '<span class="muted">None</span>'}</td>
            <td>${orderLabel}</td>
            <td>${leg.distance_mi} mi</td>
            <td>${formatMinutes(leg.drive_min)}</td>
            <td>${fmtPlanTime(leg.start_min)} → ${fmtPlanTime(leg.arrive_min != null ? leg.arrive_min : leg.end_min)}</td>
            <td style="${profitColor}"><strong>${formatUsd(profitVal)}</strong></td>
          </tr>`;
        })
        .join('');
    })
    .join('');

  const latePenaltyUsd = Number(plan.late_penalty_usd) || 0;
  const hotelCostUsd = Number(plan.day_cab_hotel_cost_usd) || 0;
  const retBobtailMi = Number(plan.day_cab_return_bobtail_miles) || 0;
  const penaltyText = (latePenaltyUsd > 0 ? ` · Late Penalty: -${formatUsd(latePenaltyUsd)}` : '') + (hotelCostUsd > 0 ? ` · Hotel: -${formatUsd(hotelCostUsd)}` : '') + (retBobtailMi > 0 ? ` · Return Bobtail: ${retBobtailMi} mi` : '');
  const lateBanner = lateCount > 0
    ? `<div class="banner error" style="margin:10px 0;"><strong>Deadline Alert:</strong> ${lateCount} order(s) exceed their delivery deadline (total late: ${formatMinutes(plan.total_late_min || 0)}). Fixed penalty applied: -${formatUsd(latePenaltyUsd)}. Showing best-found plan maximizing net profit after penalties.</div>`
    : '';

  const rejects = plan.recommended_rejects || [];
  const rejectSection = rejects.length > 0
    ? `<div class="banner warn" style="margin:10px 0;">
        <strong>Recommended to Reject (Physically Infeasible — ${rejects.length}):</strong>
        <span class="muted">These orders cannot meet their deadline even with a tractor and trailer already at origin (Load + Direct Drive + Unload &gt; Deadline).</span>
        <ul style="margin:6px 0 0 18px;padding:0;">
          ${rejects.map((r) => `<li><strong>${r.load_id}</strong> (${r.origin_terminal} → ${r.destination_terminal}, ${r.distance_mi} mi): Physical min <strong>${formatMinutes(r.min_physical_min)}</strong> (${r.load_min}m load + ${formatMinutes(r.drive_min)} drive + ${r.unload_min}m unload) vs deadline ${fmtPlanTime(r.deadline_min)} — short by <strong>${formatMinutes(r.shortfall_min)}</strong></li>`).join('')}
        </ul>
      </div>`
    : '';

  const optionCardsHtml = options.length > 1
    ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin:0 0 12px 0;">
        ${options.map((opt, idx) => {
          const isActive = idx === activeIdx;
          const optLate = opt.late_order_count || 0;
          const optEmpty = Number(opt.empty_miles_total || 0);
          const optHotel = Number(opt.day_cab_hotel_cost_usd || 0);
          return `<button type="button" data-option-idx="${idx}" style="text-align:left;padding:10px 12px;border-radius:10px;cursor:pointer;border:${isActive ? '2px solid var(--accent, #3b82f6)' : '1px solid var(--border, #334155)'};background:${isActive ? 'rgba(59,130,246,0.14)' : 'var(--card-bg, #1e293b)'};color:inherit;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <strong style="font-size:0.95rem;">Option ${idx + 1}: ${opt.option_label || 'Plan'}</strong>
              ${isActive ? '<span class="badge ok" style="font-size:0.7rem;">Selected</span>' : ''}
            </div>
            <div class="muted" style="font-size:0.78rem;margin:2px 0 6px;">${opt.option_desc || ''}</div>
            <div style="font-size:0.84rem;display:flex;flex-wrap:wrap;gap:10px;">
              <span style="color:${opt.total_estimated_profit_usd < 0 ? 'var(--danger)' : 'var(--success)'};"><strong>${formatUsd(opt.total_estimated_profit_usd)}</strong></span>
              <span>Late: <strong>${optLate}</strong>${optLate > 0 ? ` (${formatMinutes(opt.total_late_min || 0)})` : ''}</span>
              <span>Empty: <strong>${optEmpty.toFixed(1)} mi</strong></span>
              ${optHotel > 0 ? `<span>Hotel: <strong>-${formatUsd(optHotel)}</strong></span>` : ''}
            </div>
          </button>`;
        }).join('')}
      </div>`
    : '';

  return `
    ${optionCardsHtml}
    <div class="kpi-row">
      <div class="kpi"><div class="label">Solver Status</div><div class="val" style="color:${lateCount > 0 ? 'var(--danger)' : 'inherit'};">${plan.solver_status}</div></div>
      <div class="kpi"><div class="label">Late Orders</div><div class="val" style="color:${lateCount > 0 ? 'var(--danger)' : 'var(--success)'};">${lateCount}${lateCount > 0 ? ` (${formatMinutes(plan.total_late_min || 0)})` : ''}</div></div>
      <div class="kpi"><div class="label">Makespan</div><div class="val">${formatMinutes(plan.makespan_min || 0)}</div></div>
      <div class="kpi"><div class="label">Live Avg Speed</div><div class="val">${plan.avg_speed_mph_used ?? 45} mph</div></div>
      <div class="kpi"><div class="label">Estimated Profit</div><div class="val" style="color:${plan.total_estimated_profit_usd < 0 ? 'var(--danger)' : 'var(--success)'};">${formatUsd(plan.total_estimated_profit_usd)}</div></div>
    </div>
    ${lateBanner}
    ${rejectSection}
    <p class="muted">${plannedAtBadge ? `${plannedAtBadge} · ` : ''}Algorithm: ${plan.algorithm_name} · Iterations: ${plan.iterations || 1}${plan.elapsed_ms != null ? ` (${plan.elapsed_ms} ms)` : ''} · Revenue: ${formatUsd(plan.total_revenue_usd)} · Driver: ${formatUsd(plan.total_driver_cost_usd)} · Fuel: ${formatUsd(plan.total_fuel_cost_usd)}${penaltyText}${baseMin != null ? ` · Plan base: ${formatSimClock(baseMin)}` : ' · Clock starts at t = 0h 00m'} (Dock: ${plan.base_dock_minutes_used ?? 15}m + ${plan.minutes_per_pallet_used ?? 2}m/plt, Drop &amp; Hook: ${plan.drop_hook_minutes_used ?? 15}m, Liquid Pump: ${plan.liquid_pump_rate_gpm_used ?? 100} GPM).${plan.stopped_by_user ? ' · Stopped by user (best found retained)' : ''}</p>
    <h4>Order Dispatch Schedule (Order-Centric)</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Order</th><th>Leg Route</th><th>Tractor</th><th>Trailer</th><th>Load → Delivered</th><th>Deadline</th><th>Slack</th><th>Status</th></tr></thead>
        <tbody>${orderScheduleRows}</tbody>
      </table>
    </div>
    <h4 style="margin-top:14px;">Tractor Movement Schedule (Tractor-Centric · Driving Only)</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Tractor</th><th>Leg Route</th><th>Type</th><th>Trailer</th><th>Orders</th><th>Miles</th><th>Drive Time</th><th>Depart → Arrive</th><th>Profit</th></tr></thead>
        <tbody>${tractorScheduleRows}</tbody>
      </table>
    </div>
    <h4 style="margin-top:14px;">Tractor Terminal Stop &amp; Wait Schedule</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Tractor</th><th>Terminal</th><th>Stop Type</th><th>Arrive → Depart / Done</th><th>Total Wait</th><th>Breakdown</th></tr></thead>
        <tbody>${buildStopScheduleRows(tractorSchedules, baseMin)}</tbody>
      </table>
    </div>
  `;
}


// V5.7.5: Automatic same-highway dangling-gap bridge cache (closes rare NHS dropouts
// like Folsom US-50, Bakersfield SR-58, SF US-101, Long Beach SR-47/I-710 without re-fetching).
const gapBridgeCache = new WeakMap();

function haversineMiFast(lat1, lng1, lat2, lng2) {
  const dy = (lat2 - lat1) * 69.0;
  const dx = (lng2 - lng1) * 69.0 * Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
  return Math.hypot(dx, dy);
}

function getBridgedRenderSegments(renderSegs) {
  if (!Array.isArray(renderSegs) || renderSegs.length === 0) return renderSegs;
  const cached = gapBridgeCache.get(renderSegs);
  if (cached) return cached;

  const CONNECTED_MI = 0.12;
  const MAX_BRIDGE_MI = 3.5;
  const byHw = new Map();
  for (const seg of renderSegs) {
    if (!seg?.hw || !Array.isArray(seg.coords) || seg.coords.length < 2) continue;
    if (!byHw.has(seg.hw)) byHw.set(seg.hw, []);
    byHw.get(seg.hw).push(seg);
  }

  const bridges = [];
  for (const [hw, segs] of byHw.entries()) {
    const ends = [];
    for (let si = 0; si < segs.length; si++) {
      const c = segs[si].coords;
      const n = c.length;
      const sLat = c[0][0], sLng = c[0][1];
      const sInLat = c[1][0], sInLng = c[1][1];
      const eLat = c[n - 1][0], eLng = c[n - 1][1];
      const eInLat = c[n - 2][0], eInLng = c[n - 2][1];
      // Outward tangent vector (pointing INTO the gap away from the segment)
      const sdLat = sLat - sInLat, sdLng = sLng - sInLng;
      const sLen = Math.hypot(sdLat, sdLng) || 1;
      const edLat = eLat - eInLat, edLng = eLng - eInLng;
      const eLen = Math.hypot(edLat, edLng) || 1;
      ends.push({ si, lat: sLat, lng: sLng, ux: sdLng / sLen, uy: sdLat / sLen, edge_id: segs[si].edge_id, isOpen: true });
      ends.push({ si, lat: eLat, lng: eLng, ux: edLng / eLen, uy: edLat / eLen, edge_id: segs[si].edge_id, isOpen: true });
    }
    // Spatial bucket (~0.004 deg ~ 0.25 mi) to identify already-connected endpoints in O(N)
    const buckets = new Map();
    const bKey = (lat, lng) => `${Math.floor(lat / 0.004)},${Math.floor(lng / 0.004)}`;
    for (let i = 0; i < ends.length; i++) {
      const k = bKey(ends[i].lat, ends[i].lng);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(i);
    }
    for (let i = 0; i < ends.length; i++) {
      const a = ends[i];
      const by = Math.floor(a.lat / 0.004), bx = Math.floor(a.lng / 0.004);
      for (let dy = -1; dy <= 1 && a.isOpen; dy++) {
        for (let dx = -1; dx <= 1 && a.isOpen; dx++) {
          const list = buckets.get(`${by + dy},${bx + dx}`);
          if (!list) continue;
          for (const j of list) {
            if (j === i || ends[j].si === a.si) continue;
            if (haversineMiFast(a.lat, a.lng, ends[j].lat, ends[j].lng) <= CONNECTED_MI) {
              a.isOpen = false;
              break;
            }
          }
        }
      }
    }
    // Collect dangling endpoints and greedily pair closest collinear facing ends
    const open = ends.filter((e) => e.isOpen);
    const used = new Set();
    const cands = [];
    for (let i = 0; i < open.length; i++) {
      const a = open[i];
      for (let j = i + 1; j < open.length; j++) {
        const b = open[j];
        if (a.si === b.si) continue;
        const d = haversineMiFast(a.lat, a.lng, b.lat, b.lng);
        if (d <= CONNECTED_MI || d > MAX_BRIDGE_MI) continue;
        const vx = b.lng - a.lng, vy = b.lat - a.lat;
        const vLen = Math.hypot(vx, vy) || 1;
        const nux = vx / vLen, nuy = vy / vLen;
        const dotA = a.ux * nux + a.uy * nuy;
        const dotB = b.ux * (-nux) + b.uy * (-nuy);
        if (dotA > 0.35 && dotB > 0.35) {
          cands.push({ i, j, d });
        }
      }
    }
    cands.sort((p, q) => p.d - q.d);
    for (const c of cands) {
      if (used.has(c.i) || used.has(c.j)) continue;
      used.add(c.i);
      used.add(c.j);
      const a = open[c.i], b = open[c.j];
      bridges.push({ hw, edge_id: a.edge_id, coords: [[a.lat, a.lng], [b.lat, b.lng]], is_bridge: true });
    }
  }

  const out = bridges.length > 0 ? [...renderSegs, ...bridges] : renderSegs;
  gapBridgeCache.set(renderSegs, out);
  return out;
}


// V5.9.0: Plan B cleanup + continuous chain merging for smooth dual-direction rendering.
// Drops stray unmodeled stubs far outside their bound logical edge, then stitches
// touching segments sharing the same (hw, edge_id) into smooth continuous polylines.
const mergedChainCache = new WeakMap();

function getMergedRenderChains(renderSegs, roadGraph) {
  if (!Array.isArray(renderSegs) || renderSegs.length === 0) return renderSegs;
  const cached = mergedChainCache.get(renderSegs);
  if (cached) return cached;

  // V5.9.2: Build per-highway index so legacy pre-V5.9 ca_render.json edge_ids
  // seamlessly remap to the nearest ~10 mi sub-edge without dropping any curved road!
  const hwEdges = new Map();
  if (roadGraph?.edges && roadGraph?.nodes) {
    for (const e of roadGraph.edges.values()) {
      const u = roadGraph.nodes.get(e.from);
      const v = roadGraph.nodes.get(e.to);
      if (!u || !v) continue;
      if (!hwEdges.has(e.highway)) hwEdges.set(e.highway, []);
      hwEdges.get(e.highway).push({ id: e.id, alat: u.lat, alng: u.lng, blat: v.lat, blng: v.lng });
    }
  }
  const filtered = [];
  for (const seg of renderSegs) {
    if (!seg?.coords || seg.coords.length < 2) continue;
    let eid = seg.edge_id;
    if (roadGraph?.edges && !roadGraph.edges.has(eid)) {
      const list = hwEdges.get(seg.hw);
      if (list && list.length > 0) {
        const mid = seg.coords[Math.floor(seg.coords.length / 2)];
        let bestId = eid;
        let bestD = Infinity;
        for (const item of list) {
          const dx = item.blng - item.alng;
          const dy = item.blat - item.alat;
          const denom = dx * dx + dy * dy;
          const t = denom > 0 ? Math.max(0, Math.min(1, ((mid[1] - item.alng) * dx + (mid[0] - item.alat) * dy) / denom)) : 0;
          const d = haversineMiFast(mid[0], mid[1], item.alat + t * dy, item.alng + t * dx);
          if (d < bestD) { bestD = d; bestId = item.id; }
        }
        // V6.2.10: Cap fallback snapping distance so unmapped far-away segments
        // never inherit congestion or urban metadata from a distant city edge.
        eid = bestD <= 10 ? bestId : null;
      }
    }
    filtered.push(eid === seg.edge_id ? seg : { ...seg, edge_id: eid });
  }

  // Group by (hw, edge_id) and greedily chain segments touching within 0.08 mi
  const TOUCH_MI = 0.08;
  const groups = new Map();
  for (const seg of filtered) {
    const key = `${seg.hw}|${seg.edge_id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seg);
  }

  const out = [];
  for (const segs of groups.values()) {
    const used = new Array(segs.length).fill(false);
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      let chain = segs[i].coords.slice();
      let grew = true;
      while (grew) {
        grew = false;
        const head = chain[0];
        const tail = chain[chain.length - 1];
        for (let j = 0; j < segs.length; j++) {
          if (used[j]) continue;
          const c = segs[j].coords;
          const s = c[0], e = c[c.length - 1];
          if (haversineMiFast(tail[0], tail[1], s[0], s[1]) <= TOUCH_MI) {
            chain.push(...c.slice(1)); used[j] = true; grew = true;
          } else if (haversineMiFast(tail[0], tail[1], e[0], e[1]) <= TOUCH_MI) {
            chain.push(...c.slice(0, -1).reverse()); used[j] = true; grew = true;
          } else if (haversineMiFast(head[0], head[1], e[0], e[1]) <= TOUCH_MI) {
            chain = [...c.slice(0, -1), ...chain]; used[j] = true; grew = true;
          } else if (haversineMiFast(head[0], head[1], s[0], s[1]) <= TOUCH_MI) {
            chain = [...c.slice(1).reverse(), ...chain]; used[j] = true; grew = true;
          }
        }
      }
      out.push({ hw: segs[i].hw, edge_id: segs[i].edge_id, coords: chain });
    }
  }

  mergedChainCache.set(renderSegs, out);
  return out;
}

function offsetPolyline(coords, offsetDeg) {
  if (!Array.isArray(coords) || coords.length < 2 || !offsetDeg) return coords;
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    const prev = coords[Math.max(0, i - 1)];
    const next = coords[Math.min(coords.length - 1, i + 1)];
    const dy = next[0] - prev[0];
    const dx = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    // Perpendicular unit vector rotated 90 deg right of travel direction
    const nx = dy / len;
    const ny = -dx / len;
    out.push([coords[i][0] + ny * offsetDeg, coords[i][1] + nx * offsetDeg]);
  }
  return out;
}

const CONE_ICON_SVG = (closed = false) => closed
  ? `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="#475569" stroke="#f8fafc" stroke-width="1.5"/><rect x="4.5" y="8.4" width="11" height="3.2" rx="1" fill="#f8fafc"/></svg>`
  : `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 2 L14.5 15.5 H5.5 Z" fill="#f97316" stroke="#0f172a" stroke-width="1.1" stroke-linejoin="round"/><path d="M7.6 8.8 H12.4 L13.1 11 H6.9 Z" fill="#ffffff"/><rect x="3.5" y="15" width="13" height="2.6" rx="1" fill="#f97316" stroke="#0f172a" stroke-width="1"/></svg>`;

function formatWeatherLine(e) {
  if (!e?.weather_label) return '';
  return `Weather: ${e.weather_icon || ''} ${e.weather_label}<br/>`;
}

function INCIDENT_ICON_SVG(isSevere = false) {
  const fill = isSevere ? '#b91c1c' : '#ef4444';
  return `<svg width="16" height="16" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));"><path d="M12 2L1 21h22L12 2z" fill="${fill}" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 9v5" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.5" r="1.2" fill="#ffffff"/></svg>`;
}

function formatTrafficBadge(e, showEnd = true) {
  if (e.incident_closed) {
    const endTxt = (showEnd && e.incident_end_min != null) ? ` · Clears ${formatSimClock(e.incident_end_min, false)}` : '';
    return `Closed (${e.incident_label || 'Severe Crash'}${endTxt})`;
  }
  if (e.weather_closed) return 'Closed (Weather)';
  if (e.is_closed) {
    const endTxt = (showEnd && e.roadwork_end_min != null) ? ` · Ends ${formatSimClock(e.roadwork_end_min, false)}` : '';
    return `Closed${endTxt}`;
  }
  const baseSpeed = Math.max(1, Number(e.base_speed_mph || 55));
  const base = baseSpeed * Number(e.speed_multiplier || 1);
  const workMult = Number(e.work_zone_multiplier ?? 1);
  const wxMult = Number(e.weather_speed_mult ?? 1);
  const incMult = Number(e.incident_speed_mult ?? 1);
  const effWork = workMult < 1 ? workMult : 1;
  const effWx = (wxMult > 0 && wxMult < 1) ? wxMult : 1;
  const effInc = (incMult > 0 && incMult < 1) ? incMult : 1;
  const rawMph = base * effWork * effWx * effInc;
  const mph = Math.round((effWx < 1 || effInc < 1) ? Math.max(5, rawMph) : (effWork < 1 ? Math.max(10, rawMph) : rawMph));
  const effRatio = mph / baseSpeed;
  const baseSt = e.traffic_state || 'clear';
  const label = (baseSt === 'congested' || effRatio < 0.55)
    ? 'Congested'
    : ((baseSt === 'slow' || effRatio < 0.85) ? 'Slow' : 'Free Flow');
  const incSuffix = e.incident_label
    ? ` (${e.incident_label}${(showEnd && e.incident_end_min != null) ? ` · Clears ${formatSimClock(e.incident_end_min, false)}` : ''})`
    : '';
  const rwSuffix = e.roadwork_type === 'lane_closure'
    ? ` (Construction${(showEnd && e.roadwork_end_min != null) ? ` · Ends ${formatSimClock(e.roadwork_end_min, false)}` : ''})`
    : '';
  return `${label} · ~${mph} mph${incSuffix}${rwSuffix}`;
}

function buildTrafficLegendHtml(ctx) {
  const counts = getTrafficSummary(ctx.roadGraph);
  const rwEvents = Array.isArray(ctx.repo?.state?.roadwork?.events) ? ctx.repo.state.roadwork.events : [];
  const laneCnt = rwEvents.filter((ev) => ev.type === 'lane_closure').length;
  const closedCnt = counts.closed;
  const tickMin = ctx.repo?.state?.traffic?.last_tick_min;
  const tsTxt = tickMin != null ? formatSimClock(tickMin, false) : '—';
  return `
    <div style="font-weight:700;margin-bottom:4px;font-size:11px;color:#0f172a;">Live Traffic · ${tsTxt}</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:3px;background:#22c55e;border-radius:2px;"></span>Free Flow (${counts.clear})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:3px;background:#eab308;border-radius:2px;"></span>Slow (${counts.slow})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:3px;background:#ef4444;border-radius:2px;"></span>Congested (${counts.congested})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:14px;height:0;flex-shrink:0;border-top:3px dashed #475569;"></span>Closed · Work (${closedCnt})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;"><span style="display:inline-block;width:14px;height:0;flex-shrink:0;border-top:3px dashed #991b1b;"></span>Closed · Crash/Weather (${Array.from(ctx.roadGraph.edges.values()).filter((e) => e.incident_closed || e.weather_closed).length})</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">${CONE_ICON_SVG(false)}<span>Road Work (${laneCnt})</span></div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">${CONE_ICON_SVG(true)}<span>Full Closure (${rwEvents.filter((ev) => ev.type === 'full_closure').length})</span></div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">${INCIDENT_ICON_SVG(false)}<span>Incidents (${(Array.isArray(ctx.repo?.state?.incidents?.events) ? ctx.repo.state.incidents.events.length : 0)})</span></div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#a855f7;"></span>Rest Area</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#f97316;border:1px solid #0f172a;"></span>Truck Stop</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#38bdf8;border:1.5px solid #0f172a;"></span>Terminal</div>
    <div style="display:flex;align-items:center;gap:6px;"><span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:#fbbf24;border:1.5px solid #0f172a;"></span>HQ Terminal</div>
  `;
}

export function refreshTrafficMapLayers(ctx) {
  if (!leafletMap || !trafficLayerGroup || !ctx?.roadGraph || typeof window.L === 'undefined') return;
  trafficLayerGroup.clearLayers();

  const zoom = leafletMap.getZoom();
  // V6.2.2: Keep zoom >= 12 dual-line split; fix corridor lookup so USDOT NHS segments
  // always split into real bidirectional parallel lines and update traffic dynamically.
  const splitDual = zoom >= 12;
  const offsetDeg = splitDual ? Math.max(0.00018, 0.00052 / Math.pow(1.45, zoom - 12)) : 0;

  // Group directed edges by physical node pair (merging concurrent highways like I-15/I-210 so max 2 lines draw)
  const corridors = new Map();
  for (const e of ctx.roadGraph.edges.values()) {
    const lo = e.from < e.to ? e.from : e.to;
    const hi = e.from < e.to ? e.to : e.from;
    const key = `${lo}|${hi}`;
    if (!corridors.has(key)) corridors.set(key, { fwd: [], rev: [] });
    if (e.from === lo) corridors.get(key).fwd.push(e);
    else corridors.get(key).rev.push(e);
  }

  const mergeDirEdges = (list) => {
    const rep = list[0];
    const anyRwClosed = list.some((x) => x.is_closed);
    const anyEmergencyClosed = list.some((x) => x.incident_closed || x.weather_closed);
    const anyClosed = anyRwClosed || anyEmergencyClosed;
    let worst = rep.traffic_state || 'clear';
    const hwSet = new Set();
    for (const x of list) {
      let xState = x.traffic_state || 'clear';
      const xSpdMult = Number(x.speed_multiplier ?? 1)
        * (Number(x.work_zone_multiplier ?? 1) < 1 ? Number(x.work_zone_multiplier) : 1)
        * ((Number(x.weather_speed_mult ?? 1) > 0 && Number(x.weather_speed_mult ?? 1) < 1) ? Number(x.weather_speed_mult) : 1)
        * ((Number(x.incident_speed_mult ?? 1) > 0 && Number(x.incident_speed_mult ?? 1) < 1) ? Number(x.incident_speed_mult) : 1);
      if (xSpdMult < 0.55) xState = worseTrafficState(xState, 'congested');
      else if (xSpdMult < 0.85) xState = worseTrafficState(xState, 'slow');
      worst = worseTrafficState(worst, xState);
      hwSet.add(x.highway);
    }
    const hws = Array.from(hwSet).join(' / ');
    return { rep, anyClosed, anyRwClosed, anyEmergencyClosed, worst, hws, list };
  };

  // Pass 1: Draw all outer dark casings first (butt lineCap eliminates 15-mi segment seams)
  const coloredItems = [];
  // V5.7.2: If pure official USDOT NHS render layer (ca_render.json) is present,
  // draw it AS-IS using the exact same dual-direction corridor logic, styling,
  // weights, offsetDeg, and popup format as the ca.json renderer below.
  const renderSegs = getMergedRenderChains(getBridgedRenderSegments(ctx?.roadRender?.segments), ctx.roadGraph);
  if (Array.isArray(renderSegs) && renderSegs.length > 0) {
    const coveredCorridors = new Set();
    const coveredHighways = new Set(renderSegs.map((s) => s.hw).filter(Boolean));
    for (const seg of renderSegs) {
      const e = ctx.roadGraph.edges.get(seg.edge_id);
      const uNode = e ? ctx.roadGraph.nodes.get(e.from) : null;
      const vNode = e ? ctx.roadGraph.nodes.get(e.to) : null;
      let withinBounds = true;
      if (e && uNode && vNode && Array.isArray(seg.coords) && seg.coords.length >= 2) {
        const mid = seg.coords[Math.floor(seg.coords.length / 2)];
        const dx = vNode.lng - uNode.lng;
        const dy = vNode.lat - uNode.lat;
        const denom = dx * dx + dy * dy;
        if (denom > 0) {
          const t = ((mid[1] - uNode.lng) * dx + (mid[0] - uNode.lat) * dy) / denom;
          if (t < -0.08 || t > 1.08) withinBounds = false;
        }
      }
      const corrKey = e ? (e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`) : null;
      const c = (e && corrKey) ? corridors.get(corrKey) : null;
      if (c && corrKey) coveredCorridors.add(corrKey);
      if (!c) {
        const wOut = e?.area_type === 'urban' ? 3.0 : 2.2;
        const clearPopup = e
          ? `${formatWeatherLine(e)}<strong>${seg.hw}</strong><br/>Traffic: ${formatTrafficBadge({ ...e, is_closed: false, traffic_state: 'clear' })}`
          : `<strong>${seg.hw}</strong>`;
        for (const sgn of [1, -1]) {
          const pairCoords = offsetPolyline(seg.coords, sgn * offsetDeg);
          window.L.polyline(pairCoords, {
            color: '#0f172a',
            weight: wOut + 1.4,
            opacity: 0.44,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(trafficLayerGroup);
          coloredItems.push({
            coords: pairCoords,
            style: { color: TRAFFIC_COLORS.clear, weight: wOut, opacity: 0.96, lineCap: 'round', lineJoin: 'round' },
            popup: clearPopup
          });
        }
        continue;
      }
      const dirs = [];
      if (c.fwd.length > 0) dirs.push(mergeDirEdges(c.fwd));
      if (c.rev.length > 0) dirs.push(mergeDirEdges(c.rev));

      if (splitDual && dirs.length >= 2) {
        for (let idx = 0; idx < dirs.length; idx++) {
          const d = dirs[idx];
          const ed = d.rep;
          const showClosed = withinBounds && d.anyClosed;
          const col = showClosed ? (d.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[d.worst] || TRAFFIC_COLORS.clear);
          const offCoords = offsetPolyline(seg.coords, idx === 0 ? offsetDeg : -offsetDeg);
          const w = ed.area_type === 'urban' ? 3.2 : 2.6;
          window.L.polyline(offCoords, {
            color: '#0f172a',
            weight: w + 1.8,
            opacity: 0.48,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(trafficLayerGroup);
          coloredItems.push({
            coords: offCoords,
            style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: showClosed ? '4, 6' : null },
            popup: `${formatWeatherLine(ed)}<strong>${d.hws} (${ed.direction})</strong><br/>Segment: ${ed.length_mi} mi · ${ed.area_type}<br/>Traffic: ${formatTrafficBadge({ ...ed, is_closed: showClosed, traffic_state: d.worst })}`
          });
        }
      } else {
        const allEdges = [...c.fwd, ...c.rev];
        const merged = mergeDirEdges(allEdges);
        const e0 = merged.rep;
        const showClosed = withinBounds && merged.anyClosed;
        const col = showClosed ? (merged.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[merged.worst] || TRAFFIC_COLORS.clear);
        const w = e0.area_type === 'urban' ? 3.2 : 2.4;
        window.L.polyline(seg.coords, {
          color: '#0f172a',
          weight: w + 1.8,
          opacity: 0.48,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(trafficLayerGroup);
        const popupLines = dirs.map((d) => `${d.rep.direction}: ${formatTrafficBadge({ ...d.rep, is_closed: d.anyClosed, traffic_state: d.worst })}`).join('<br/>');
        coloredItems.push({
          coords: seg.coords,
          style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: showClosed ? '4, 6' : null },
          popup: `${formatWeatherLine(e0)}<strong>${merged.hws}</strong> · ${e0.length_mi} mi (${e0.area_type})<br/>${popupLines}`
        });
      }
    }
    // V5.9.4: Draw any logical corridor from ca.json that has zero segments in ca_render.json
    // (e.g. non-NHS 2-lane rural highways like SR-4 Brentwood <-> Stockton I-5).
    for (const [key, c] of corridors.entries()) {
      if (coveredCorridors.has(key)) continue;
      // V6.1.1: Only draw straight ca.json fallback for genuinely unmapped highways
      // or the non-NHS SR-4 west gap (prevents floating straight sticks on I-80/SR-99).
      const sampleEdge = c.fwd[0] || c.rev[0];
      if (!sampleEdge) continue;
      const isSr4WestGap = sampleEdge.highway === 'SR-4' && String(sampleEdge.id || '').startsWith('CA_SR4_W_');
      if (coveredHighways.has(sampleEdge.highway) && !isSr4WestGap) continue;
      const dirs = [];
      if (c.fwd.length > 0) dirs.push(mergeDirEdges(c.fwd));
      if (c.rev.length > 0) dirs.push(mergeDirEdges(c.rev));
      if (dirs.length === 0) continue;

      if (splitDual && dirs.length >= 2) {
        for (let idx = 0; idx < dirs.length; idx++) {
          const d = dirs[idx];
          const ed = d.rep;
          if (!Array.isArray(ed.coords) || ed.coords.length < 2) continue;
          const col = d.anyClosed ? (d.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[d.worst] || TRAFFIC_COLORS.clear);
          const offCoords = offsetPolyline(ed.coords, idx === 0 ? offsetDeg : -offsetDeg);
          const w = ed.area_type === 'urban' ? 3.2 : 2.6;
          window.L.polyline(offCoords, {
            color: '#0f172a',
            weight: w + 1.8,
            opacity: 0.48,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(trafficLayerGroup);
          coloredItems.push({
            coords: offCoords,
            style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: d.anyClosed ? '4, 6' : null },
            popup: `${formatWeatherLine(ed)}<strong>${d.hws} (${ed.direction})</strong><br/>Segment: ${ed.length_mi} mi · ${ed.area_type}<br/>Traffic: ${formatTrafficBadge({ ...ed, is_closed: d.anyClosed, traffic_state: d.worst })}`
          });
        }
      } else {
        const allEdges = [...c.fwd, ...c.rev];
        const merged = mergeDirEdges(allEdges);
        const e0 = merged.rep;
        if (!Array.isArray(e0.coords) || e0.coords.length < 2) continue;
        const col = merged.anyClosed ? (merged.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[merged.worst] || TRAFFIC_COLORS.clear);
        const w = e0.area_type === 'urban' ? 3.2 : 2.4;
        window.L.polyline(e0.coords, {
          color: '#0f172a',
          weight: w + 1.8,
          opacity: 0.48,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(trafficLayerGroup);
        const popupLines = dirs.map((d) => `${d.rep.direction}: ${formatTrafficBadge({ ...d.rep, is_closed: d.anyClosed, traffic_state: d.worst })}`).join('<br/>');
        coloredItems.push({
          coords: e0.coords,
          style: { color: col, weight: w, opacity: 0.96, lineCap: 'round', lineJoin: 'round', dashArray: merged.anyClosed ? '4, 6' : null },
          popup: `${formatWeatherLine(e0)}<strong>${merged.hws}</strong> · ${e0.length_mi} mi (${e0.area_type})<br/>${popupLines}`
        });
      }
    }
    for (const item of coloredItems) {
      window.L.polyline(item.coords, item.style)
        .addTo(trafficLayerGroup)
        .bindPopup(item.popup);
    }
  } else {
  for (const c of corridors.values()) {
    const dirs = [];
    if (c.fwd.length > 0) dirs.push(mergeDirEdges(c.fwd));
    if (c.rev.length > 0) dirs.push(mergeDirEdges(c.rev));

    if (splitDual && dirs.length >= 2) {
      for (const d of dirs) {
        const e = d.rep;
        const col = d.anyClosed ? (d.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[d.worst] || TRAFFIC_COLORS.clear);
        const offCoords = offsetPolyline(e.coords, offsetDeg);
        const w = e.area_type === 'urban' ? 3.2 : 2.6;
        window.L.polyline(offCoords, {
          color: '#0f172a',
          weight: w + 1.8,
          opacity: 0.48,
          lineCap: 'butt',
          lineJoin: 'round',
          interactive: false
        }).addTo(trafficLayerGroup);
        coloredItems.push({
          coords: offCoords,
          style: { color: col, weight: w, opacity: 0.96, lineCap: 'butt', lineJoin: 'round', dashArray: d.anyClosed ? '4, 6' : null },
          popup: `<strong>${d.hws} (${e.direction})</strong><br/>Segment: ${e.length_mi} mi · ${e.area_type}<br/>Traffic: ${formatTrafficBadge({ ...e, is_closed: d.anyClosed, traffic_state: d.worst })}`
        });
      }
    } else {
      const allEdges = [...c.fwd, ...c.rev];
      const merged = mergeDirEdges(allEdges);
      const e0 = merged.rep;
      const col = merged.anyClosed ? (merged.anyEmergencyClosed ? TRAFFIC_COLORS.emergencyClosed : TRAFFIC_COLORS.closed) : (TRAFFIC_COLORS[merged.worst] || TRAFFIC_COLORS.clear);
      const w = e0.area_type === 'urban' ? 3.2 : 2.4;
      window.L.polyline(e0.coords, {
        color: '#0f172a',
        weight: w + 1.8,
        opacity: 0.48,
        lineCap: 'butt',
        lineJoin: 'round',
        interactive: false
      }).addTo(trafficLayerGroup);
      const popupLines = dirs.map((d) => `${d.rep.direction}: ${formatTrafficBadge({ ...d.rep, is_closed: d.anyClosed, traffic_state: d.worst })}`).join('<br/>');
      coloredItems.push({
        coords: e0.coords,
        style: { color: col, weight: w, opacity: 0.96, lineCap: 'butt', lineJoin: 'round', dashArray: merged.anyClosed ? '4, 6' : null },
        popup: `${formatWeatherLine(e0)}<strong>${merged.hws}</strong> · ${e0.length_mi} mi (${e0.area_type})<br/>${popupLines}`
      });
    }
  }
  // Pass 2: Draw all colored traffic segments cleanly on top of the casing layer
  for (const item of coloredItems) {
    window.L.polyline(item.coords, item.style)
      .addTo(trafficLayerGroup)
      .bindPopup(item.popup);
  }
  }

  // V6.2.9: Snap markers directly onto the rendered ca_render.json polyline for each edge,
  // and if two markers are too close, slide along the road itself (35%/65%/20%/80%) — never off-road.
  const renderCoordsByEdge = new Map();
  if (Array.isArray(renderSegs)) {
    for (const seg of renderSegs) {
      if (seg?.edge_id && Array.isArray(seg.coords) && seg.coords.length >= 2 && !renderCoordsByEdge.has(seg.edge_id)) {
        renderCoordsByEdge.set(seg.edge_id, seg.coords);
      }
    }
  }
  const placedMarkers = [];
  const getEdgeMarkerPoint = (e) => {
    const line = renderCoordsByEdge.get(e.id) || e.coords;
    if (!Array.isArray(line) || line.length === 0) return null;
    const fracs = [0.50, 0.35, 0.65, 0.22, 0.78];
    let chosen = line[Math.floor((line.length - 1) * 0.50)];
    for (const f of fracs) {
      const pt = line[Math.min(line.length - 1, Math.max(0, Math.round((line.length - 1) * f)))];
      const hit = placedMarkers.some((p) => Math.abs(p[0] - pt[0]) < 0.012 && Math.abs(p[1] - pt[1]) < 0.012);
      if (!hit) { chosen = pt; break; }
    }
    placedMarkers.push(chosen);
    return chosen;
  };

  // V5.3.0: Render traffic cone markers for active lane closures and closure badges for one-way full closures
  for (const e of ctx.roadGraph.edges.values()) {
    if (!e.roadwork_type || !Array.isArray(e.coords) || e.coords.length === 0) continue;
    const mid = getEdgeMarkerPoint(e);
    if (!mid) continue;
    const isClosed = e.roadwork_type === 'full_closure';
    const icon = window.L.divIcon({
      className: 'roadwork-cone-icon',
      html: CONE_ICON_SVG(isClosed),
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });
    const endTxt = e.roadwork_end_min != null ? `<br/>Ends: ${formatSimClock(e.roadwork_end_min, false)}` : '';
    const detailTxt = isClosed
      ? `Full Closure (${e.direction}) · Detour active`
      : formatTrafficBadge(e, false);
    window.L.marker(mid, { pane: 'markersTopPane', icon })
      .addTo(trafficLayerGroup)
      .bindPopup(`<strong>${e.highway} (${e.direction})</strong><br/>${detailTxt}${endTxt}`);
  }

  // V6.2.0: Render red alert markers for active weather-linked NPC traffic incidents
  for (const e of ctx.roadGraph.edges.values()) {
    if (!e.incident_label || !Array.isArray(e.coords) || e.coords.length === 0) continue;
    const mid = getEdgeMarkerPoint(e);
    if (!mid) continue;
    const isSevere = Boolean(e.incident_closed);
    const icon = window.L.divIcon({
      className: 'incident-alert-icon',
      html: INCIDENT_ICON_SVG(isSevere),
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });
    const endTxt = e.incident_end_min != null ? `<br/>Est. Clear: ${formatSimClock(e.incident_end_min, false)}` : '';
    window.L.marker(mid, { pane: 'markersTopPane', icon })
      .addTo(trafficLayerGroup)
      .bindPopup(`<strong>${e.highway} (${e.direction})</strong><br/>${formatWeatherLine(e)}${e.incident_label}${isSevere ? ' · Road Closed' : ''}${endTxt}`);
  }

  for (const c of ctx.roadGraph.connectors.values()) {
    window.L.polyline(c.coords, { color: '#475569', weight: 1.5, dashArray: '3, 4', opacity: 0.8 }).addTo(trafficLayerGroup);
  }

  if (trafficLegendEl) {
    trafficLegendEl.innerHTML = buildTrafficLegendHtml(ctx);
  }
}

function initMap(mapEl, ctx) {
  if (!mapEl) return;
  if (typeof window.L !== 'undefined') {
    try {
      if (leafletMap) { leafletMap.remove(); leafletMap = null; trafficLayerGroup = null; trafficLegendEl = null; }
      leafletMap = window.L.map(mapEl, { preferCanvas: true, renderer: window.L.canvas({ tolerance: 8 }) }).setView([36.2, -119.5], 6);
      // OSM Standard with subtle desaturation CSS (keeps hwy vs local roads distinguishable)
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 15
      }).addTo(leafletMap);
      // Dedicated top pane so Rest Areas, Truck Stops, and Terminals are never covered by traffic lines
      const markerPane = leafletMap.createPane('markersTopPane');
      markerPane.style.zIndex = '650';
      // V6.2.1: Dedicated HQ pane strictly above all markers, cones, incidents, and terminals
      const hqPane = leafletMap.createPane('hqTopPane');
      hqPane.style.zIndex = '680';
      // V5.7.3: Dedicated SVG renderer for top markers so preferCanvas does NOT
      // create a full-viewport <canvas> on z-index 650 that blocks road clicks below.
      const topMarkerRenderer = window.L.svg({ pane: 'markersTopPane' });
      const hqMarkerRenderer = window.L.svg({ pane: 'hqTopPane' });
      if (ctx.geoJson) {
        window.L.geoJSON(ctx.geoJson, {
          interactive: false,
          style: (f) => (f.properties?.kind === 'active_state'
            ? { color: '#0284c7', weight: 1.6, dashArray: '5, 4', opacity: 0.75, fillOpacity: 0.04 }
            : { color: '#64748b', weight: 0.9, opacity: 0.50, fillOpacity: 0.01 })
        }).addTo(leafletMap);
      }
      // V5.1.0: Live traffic highway layer (auto-splits dual directions at zoom >= 9)
      if (ctx.roadGraph) {
        trafficLayerGroup = window.L.layerGroup().addTo(leafletMap);
        const legend = window.L.control({ position: 'bottomright' });
        legend.onAdd = () => {
          const div = window.L.DomUtil.create('div', 'traffic-legend');
          div.style.cssText = 'background:rgba(255,255,255,0.90);padding:7px 10px;border-radius:8px;font-size:11px;line-height:1.35;color:#1e293b;box-shadow:0 2px 8px rgba(15,23,42,0.18);border:1px solid rgba(15,23,42,0.12);';
          trafficLegendEl = div;
          div.innerHTML = buildTrafficLegendHtml(ctx);
          return div;
        };
        legend.addTo(leafletMap);
        refreshTrafficMapLayers(ctx);
        leafletMap.on('zoomend', () => refreshTrafficMapLayers(ctx));

        // Rest Areas layer (clickable popups, no truck icons rendered)
        for (const ra of ctx.roadGraph.restAreas || []) {
          const isTruckStop = ra.type === 'Commercial Truck Stop';
          window.L.circleMarker([ra.lat, ra.lng], {
            pane: 'markersTopPane',
            renderer: topMarkerRenderer,
            radius: isTruckStop ? 4.5 : 3.5,
            color: '#0f172a',
            fillColor: isTruckStop ? '#f97316' : '#a855f7',
            fillOpacity: 0.95,
            weight: 0.8
          })
            .addTo(leafletMap)
            .bindPopup(`<strong>${ra.name}</strong><br/>${ra.highway} (${ra.direction}) · ${ra.type}<br/>Parking: ${ra.parking_spaces} spaces<br/>Amenities: ${(ra.amenities || []).join(', ')}`);
        }
      }
      // Terminals: draw regular terminals first, then HQ strictly on top (hqTopPane)
      const sortedTerms = [...ctx.terminals].sort((a, b) => Number(Boolean(a.is_hq)) - Number(Boolean(b.is_hq)));
      for (const t of sortedTerms) {
        const count = ctx.repo.state.equipment_units.filter((u) => u.current_terminal === t.code && u.status !== 'Archived').length;
        const m = window.L.circleMarker([t.lat, t.lng], {
          pane: t.is_hq ? 'hqTopPane' : 'markersTopPane',
          renderer: t.is_hq ? hqMarkerRenderer : topMarkerRenderer,
          radius: t.is_hq ? 6.5 : 5.2,
          color: '#0f172a',
          fillColor: t.is_hq ? '#fbbf24' : '#38bdf8',
          fillOpacity: 1.0,
          weight: t.is_hq ? 2.0 : 1.5
        })
          .addTo(leafletMap)
          .bindPopup(`<strong>${t.code} — ${t.name}</strong>${t.logistics_zone ? `<br/>${t.logistics_zone}` : ''}<br/>Active Units: ${count}`);
        if (t.is_hq && typeof m.bringToFront === 'function') m.bringToFront();
      }
      return;
    } catch {
      // Fall through to offline SVG renderer
    }
  }

  // Offline SVG Lower-48 + CA Terminal Map fallback
  const proj = ([lng, lat]) => [((lng + 127) / 62) * 600, ((51 - lat) / 28) * 320];
  const paths = (ctx.geoJson?.features || [])
    .map((f) => {
      const pts = f.geometry.coordinates[0].map(proj).map((p) => p.join(',')).join(' ');
      const stroke = f.properties?.kind === 'active_state' ? '#38bdf8' : '#475569';
      const fill = f.properties?.kind === 'active_state' ? 'rgba(56,189,248,0.18)' : 'rgba(148,163,184,0.06)';
      return `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`;
    })
    .join('');

  const dots = ctx.terminals
    .map((t) => {
      const [x, y] = proj([t.lng, t.lat]);
      const col = t.is_hq ? '#fbbf24' : '#38bdf8';
      return `<circle cx="${x}" cy="${y}" r="5" fill="${col}" /><text x="${x + 7}" y="${y + 4}" fill="#e2e8f0" font-size="11">${t.code}</text>`;
    })
    .join('');

  mapEl.innerHTML = `<svg viewBox="0 0 600 320" width="100%" height="100%">${paths}${dots}<text x="12" y="305" fill="#94a3b8" font-size="11">Offline Lower 48 GeoJSON Map (Leaflet tiles load automatically when online)</text></svg>`;
}

function buildStopScheduleRows(tractorSchedules, baseMin = null) {
  const fmtTime = (relMin) => baseMin != null ? formatSimClock(baseMin + Number(relMin)) : formatMinutes(relMin);
  const rows = [];
  for (const ts of tractorSchedules || []) {
    const stops = buildTractorTerminalStops(ts);
    stops.forEach((st, idx) => {
      const isFirst = idx === 0;
      const roleBadge = st.role === 'Pre-Trip'
        ? '<span class="badge badge-warn">Pre-Trip</span>'
        : st.role === 'Post-Trip'
          ? '<span class="badge badge-warn">Post-Trip</span>'
        : st.role === 'Origin'
          ? '<span class="badge badge-info">Origin</span>'
          : st.role === 'Intermediate'
            ? '<span class="badge badge-warn">Stop</span>'
            : '<span class="badge badge-ok">Destination</span>';
      rows.push(`
        <tr>
          <td>${isFirst ? `<strong>${st.tractor_unit_number}</strong>` : '<span class="muted">↳</span>'}</td>
          <td><strong>${st.terminal}</strong></td>
          <td>${roleBadge}</td>
          <td>${fmtTime(st.start_min)} → ${fmtTime(st.end_min)}</td>
          <td>${formatMinutes(st.wait_min)}</td>
          <td class="muted">${st.breakdown}</td>
        </tr>`);
    });
  }
  return rows.join('') || '<tr><td colspan="6" class="muted">No terminal stops.</td></tr>';
}

function renderRepositionMode(container, ctx, modeSwitcher, historyRows) {
  const tractors = ctx.repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
  const trailers = ctx.repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.status === 'Available');
  const s = ctx.repo.state.settings;

  // Sequentially project tractor & trailer locations so chained legs see accurate co-located trailers
  const trkLoc = new Map(tractors.map((t) => [t.id, t.current_terminal]));
  const trlLoc = new Map(trailers.map((tr) => [tr.id, tr.current_terminal]));

  const legRows = repoLegs
    .map((leg, idx) => {
      const selectedTrkId = leg.tractor_unit_id ? Number(leg.tractor_unit_id) : null;
      const curOrigin = selectedTrkId && trkLoc.has(selectedTrkId) ? trkLoc.get(selectedTrkId) : null;

      // Filter trailers to only those currently at the same terminal as the selected tractor
      const matchingTrailers = curOrigin
        ? trailers.filter((tr) => trlLoc.get(tr.id) === curOrigin)
        : [];
      let selectedTrlId = leg.trailer_unit_id ? Number(leg.trailer_unit_id) : null;
      if (selectedTrlId && !matchingTrailers.some((tr) => tr.id === selectedTrlId)) {
        leg.trailer_unit_id = '';
        selectedTrlId = null;
        currentRepoPlan = null;
      }

      const trkOpts = tractors
        .map((t) => `<option value="${t.id}" ${selectedTrkId === t.id ? 'selected' : ''}>${t.unit_number} (${t.cab_type || 'Tractor'} · ${trkLoc.get(t.id)})</option>`)
        .join('');
      const trlOpts = `<option value="">None (Bobtail)</option>` + matchingTrailers
        .map((tr) => `<option value="${tr.id}" ${selectedTrlId === tr.id ? 'selected' : ''}>${tr.unit_number} (${trlLoc.get(tr.id)})</option>`)
        .join('');
      const destOpts = ctx.terminals
        .map((tm) => `<option value="${tm.code}" ${leg.destination_terminal === tm.code ? 'selected' : ''}>${tm.code} — ${tm.name}</option>`)
        .join('');
      const previewTrip = currentRepoPlan?.trips?.[idx];
      const routeHint = previewTrip
        ? `${previewTrip.origin_terminal} → ${previewTrip.destination_terminal} (${previewTrip.empty_miles} mi · ${previewTrip.leg_type})`
        : (curOrigin && leg.destination_terminal ? `${curOrigin} → ${leg.destination_terminal}` : '—');
      const costCell = previewTrip
        ? `<strong style="color:var(--danger);">-${formatUsd(previewTrip.cost_usd)}</strong>${(previewTrip.hotel_cost_usd || 0) > 0 ? `<div class="muted" style="font-size:11px;">incl. $${previewTrip.hotel_cost_usd} hotel</div>` : ''}`
        : '<span class="muted">—</span>';

      // Advance projected locations for subsequent legs
      if (selectedTrkId && leg.destination_terminal && curOrigin && leg.destination_terminal !== curOrigin) {
        trkLoc.set(selectedTrkId, leg.destination_terminal);
        if (selectedTrlId) trlLoc.set(selectedTrlId, leg.destination_terminal);
      }

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><select class="repo-trk" data-idx="${idx}">${trkOpts || '<option value="">No tractors</option>'}</select></td>
          <td><select class="repo-trl" data-idx="${idx}">${trlOpts}</select></td>
          <td><select class="repo-dest" data-idx="${idx}">${destOpts}</select></td>
          <td class="muted">${routeHint}</td>
          <td><button class="btn btn-danger btn-sm repo-del" data-idx="${idx}" ${repoLegs.length <= 1 ? 'disabled' : ''}>Delete</button></td>
          <td>${costCell}</td>
        </tr>`;
    })
    .join('');

  const summaryHtml = currentRepoPlan
    ? `<div class="kpi-row" style="margin-top:12px;">
        <div class="kpi"><div class="label">Total Legs</div><div class="val">${currentRepoPlan.trips.length}</div></div>
        <div class="kpi"><div class="label">Total Miles</div><div class="val">${currentRepoPlan.total_miles} mi</div></div>
        <div class="kpi"><div class="label">Makespan</div><div class="val">${formatMinutes(currentRepoPlan.makespan_min)}</div></div>
        <div class="kpi"><div class="label">Driver + Fuel${(currentRepoPlan.day_cab_recovery_cost_usd || 0) > 0 ? ' + Recovery' : ''}${(currentRepoPlan.day_cab_hotel_cost_usd || 0) > 0 ? ' + Hotel' : ''}</div><div class="val">${formatUsd(currentRepoPlan.total_driver_cost_usd)} + ${formatUsd(currentRepoPlan.total_fuel_cost_usd)}${(currentRepoPlan.day_cab_recovery_cost_usd || 0) > 0 ? ` + ${formatUsd(currentRepoPlan.day_cab_recovery_cost_usd)}` : ''}${(currentRepoPlan.day_cab_hotel_cost_usd || 0) > 0 ? ` + ${formatUsd(currentRepoPlan.day_cab_hotel_cost_usd)}` : ''}</div></div>
        <div class="kpi"><div class="label">Total Cost</div><div class="val" style="color:var(--danger);">-${formatUsd(currentRepoPlan.total_cost_usd)}</div></div>
      </div>`
    : '<p class="muted" style="margin-top:10px;">Configure legs above, then click <strong>Calculate Cost &amp; Preview</strong>. Editing any row clears the preview until recalculated.</p>';

  container.innerHTML = `
    ${modeSwitcher}

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;">Equipment Repositioning (Empty / Bobtail)</h2>
          <p class="muted" style="margin:4px 0 0;">Move tractors alone (<strong>Bobtail</strong>) or pull empty trailers (<strong>Empty</strong>) at the same terminal. Day Cab: &le; <strong>${s.day_cab_short_recovery_miles ?? 100} mi</strong> recovery ($${s.day_cab_short_recovery_rate_usd_per_mile ?? 2}/mi, capped at $${s.day_cab_hotel_fee_usd ?? 150}); &gt; ${s.day_cab_short_recovery_miles ?? 100} mi hotel +$${s.day_cab_hotel_fee_usd ?? 150}; hard max <strong>${s.day_cab_hard_max_miles || 450} mi</strong>.</p>
        </div>
        <div class="row-actions">
          <button id="repoAddLegBtn" class="btn btn-secondary">+ Add Leg</button>
          <button id="repoPreviewBtn" class="btn btn-primary" ${tractors.length === 0 ? 'disabled' : ''}>Calculate Cost &amp; Preview</button>
          <button id="repoSaveBtn" class="btn btn-primary" ${currentRepoPlan ? '' : 'disabled'}>Start Reposition</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Tractor</th><th>Trailer (Same Terminal)</th><th>Destination</th><th>Route Preview</th><th>Action</th><th>Est. Cost</th></tr></thead>
          <tbody>${legRows}</tbody>
        </table>
      </div>
      ${summaryHtml}
    </div>

    <details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;user-select:none;">Completed Dispatch History (${ctx.repo.state.dispatch_history.length})</summary>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Plan</th><th>Status</th><th>Trips</th><th>Late</th><th>Revenue</th><th>Driver</th><th>Fuel</th><th>Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="8" class="muted">No saved dispatch snapshots yet.</td></tr>'}</tbody>
        </table>
      </div>
    </details>
  `;

  initMap(container.querySelector('#opsMap'), ctx);

  container.querySelector('#modeFreightBtn')?.addEventListener('click', () => {
    opsMode = 'freight';
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeRepoBtn')?.addEventListener('click', () => {
    opsMode = 'reposition';
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeActiveBtn')?.addEventListener('click', () => {
    opsMode = 'active';
    renderOperationsView(container, ctx);
  });

  const invalidate = () => {
    currentRepoPlan = null;
  };

  container.querySelectorAll('.repo-trk').forEach((sel) => {
    sel.addEventListener('change', () => {
      repoLegs[Number(sel.dataset.idx)].tractor_unit_id = sel.value ? Number(sel.value) : '';
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    });
  });
  container.querySelectorAll('.repo-trl').forEach((sel) => {
    sel.addEventListener('change', () => {
      repoLegs[Number(sel.dataset.idx)].trailer_unit_id = sel.value ? Number(sel.value) : '';
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    });
  });
  container.querySelectorAll('.repo-dest').forEach((sel) => {
    sel.addEventListener('change', () => {
      repoLegs[Number(sel.dataset.idx)].destination_terminal = sel.value;
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    });
  });
  container.querySelectorAll('.repo-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      repoLegs.splice(Number(btn.dataset.idx), 1);
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    });
  });

  container.querySelector('#repoAddLegBtn')?.addEventListener('click', () => {
    const firstTrk = tractors[0];
    const altTerm = ctx.terminals.find((t) => t.code !== firstTrk?.current_terminal)?.code || ctx.terminals[0]?.code || 'SD';
    repoLegs.push({ tractor_unit_id: firstTrk?.id || '', trailer_unit_id: '', destination_terminal: altTerm });
    invalidate();
    renderRepositionMode(container, ctx, modeSwitcher, historyRows);
  });

  container.querySelector('#repoPreviewBtn')?.addEventListener('click', () => {
    try {
      currentRepoPlan = evaluateManualRepositionPlan({
        legs: repoLegs,
        tractorsInput: tractors,
        trailersInput: trailers,
        distanceLookup: (a, b) => ctx.routing.getDistance(a, b),
        settings: ctx.repo.state.settings
      });
      ctx.showBanner(`Reposition preview ready: ${currentRepoPlan.trips.length} leg(s), total cost ${formatUsd(currentRepoPlan.total_cost_usd)}.`, 'success');
      renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    } catch (err) {
      currentRepoPlan = null;
      ctx.showBanner(err.message, 'error');
      renderRepositionMode(container, ctx, modeSwitcher, historyRows);
    }
  });

  container.querySelector('#repoSaveBtn')?.addEventListener('click', () => {
    if (!currentRepoPlan) return;
    try {
      const started = ctx.repo.startDispatch(currentRepoPlan);
      currentRepoPlan = null;
      repoLegs = [];
      opsMode = 'active';
      ctx.showBanner(`Started ${started.plan_code} (Reposition) at ${formatSimClock(started.started_at_min)}. Assigned units are now In Transit.`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildActiveDispatchesInnerHtml(ctx) {
  const active = ctx.repo.state.active_dispatches || [];
  const simTime = ctx.repo.state.sim_clock?.sim_time_min || 0;
  if (active.length === 0) {
    return '<p class="muted">No active dispatches right now. Start a plan from <strong>Freight Dispatch</strong> or <strong>Equipment Repositioning</strong> to monitor live progress here.</p>';
  }

  return active.map((plan) => {
    const startAt = Number(plan.started_at_min || 0);
    const endAt = Number(plan.end_at_min || startAt);
    const totalSpan = Math.max(1, endAt - startAt);
    const overallPct = Math.min(100, Math.max(0, Math.round(((simTime - startAt) / totalSpan) * 100)));
    const remainingMin = Math.max(0, endAt - simTime);
    const isFreight = plan.plan_kind !== 'Reposition';
    const viewMode = isFreight ? (activeCardViewMode[plan.plan_code] || 'tractor') : 'tractor';

    const tractorIds = Array.from(new Set((plan.trips || []).map((t) => t.tractor_unit_id).filter((id) => id != null)));
    const roadGraph = ctx.roadGraph || null;
    const pathCache = new Map();
    const getCachedPath = (orig, dest) => {
      if (!roadGraph || !orig || !dest || orig === dest) return null;
      const key = `${orig}->${dest}`;
      if (!pathCache.has(key)) {
        try { pathCache.set(key, roadGraph.findShortestPath(orig, dest, { mode: 'time' })); }
        catch { pathCache.set(key, null); }
      }
      return pathCache.get(key);
    };
    const getLiveLegInfo = (tid) => {
      if (!roadGraph) return null;
      const legs = (plan.trips || [])
        .filter((t) => t.tractor_unit_id === tid)
        .sort((a, b) => (a.start_min ?? 0) - (b.start_min ?? 0));
      for (const leg of legs) {
        const dep = leg.start_min != null ? Number(leg.start_min) : null;
        const arr = leg.arrive_min != null ? Number(leg.arrive_min) : null;
        if (dep == null || arr == null || arr <= dep) continue;
        if (simTime >= dep && simTime < arr) {
          const p = getCachedPath(leg.origin_terminal, leg.destination_terminal);
          if (!p) return null;
          const frac = Math.min(1, Math.max(0, (simTime - dep) / (arr - dep)));
          const distMi = p.distance_miles * frac;
          const pos = roadGraph.describeEdgePosition(p, distMi);
          const remMin = roadGraph.estimateRemainingMinutes(p, distMi);
          const edgePos = roadGraph.getPositionAlongPath(p, distMi);
          const liveEdge = edgePos?.edge_id ? roadGraph.edges.get(edgePos.edge_id) : null;
          const weatherText = liveEdge?.weather_label ? `${liveEdge.weather_icon || ''} ${liveEdge.weather_label}`.trim() : '';
          return { pos, remMin, weatherText, origin: leg.origin_terminal, dest: leg.destination_terminal };
        }
      }
      return null;
    };

    const tractorRows = tractorIds.map((tid) => {
      const unit = ctx.repo.state.equipment_units.find((u) => u.id === tid);
      const tNum = unit?.unit_number || (plan.trips || []).find((t) => t.tractor_unit_id === tid)?.tractor_unit_number || `Tractor #${tid}`;
      const st = getTractorLiveState(plan, tid, simTime);
      const liveRoad = st.phase === 'Driving' ? getLiveLegInfo(tid) : null;
      const closureSt = (st.phase === 'Driving' && ctx.dispatchClosureStatus) ? (ctx.dispatchClosureStatus.get(tid) || null) : null;
      return { tNum, st, liveRoad, closureSt };
    });

    const phaseCounts = {};
    for (const r of tractorRows) {
      phaseCounts[r.st.phase] = (phaseCounts[r.st.phase] || 0) + 1;
    }
    const countsText = Object.entries(phaseCounts).map(([k, v]) => `${v} ${k}`).join(' · ');

    const bodyHtml = viewMode === 'order' && isFreight
      ? `<div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>Order</th><th>Commodity</th><th>Detail</th><th>Route</th><th>Live Status</th><th>Progress</th><th>ETA vs Deadline</th></tr></thead>
            <tbody>
              ${(plan.order_schedules || []).map((os) => {
                const st = getOrderLiveState(plan, os, simTime);
                let liveEtaMin = st.eta_min;
                if (roadGraph && st.phase === 'Driving' && os.origin_terminal && os.destination_terminal) {
                  const p = getCachedPath(os.origin_terminal, os.destination_terminal);
                  if (p) {
                    const frac = Math.min(1, Math.max(0, (Number(st.pct) || 0) / 100));
                    const dynRem = roadGraph.estimateRemainingMinutes(p, p.distance_miles * frac);
                    if (Number.isFinite(dynRem) && dynRem >= 0) {
                      liveEtaMin = Math.round(simTime + dynRem);
                    }
                  }
                }
                const isLate = os.deadline_min != null && liveEtaMin > os.deadline_min + 1e-3;
                const ordObj = (ctx.repo.state.freight_orders || []).find((o) => o.load_id === os.load_id || o.id === os.order_id);
                const commodity = ordObj?.commodity || os.commodity || '—';
                const cargoTxt = !ordObj
                  ? (os.weight_lbs != null ? `${Number(os.weight_lbs).toLocaleString()} lbs` : '—')
                  : ordObj.required_trailer_type === 'Tanker'
                    ? `${Number(ordObj.weight_lbs || 0).toLocaleString()} lbs · ${Number(ordObj.volume_gal || 0).toLocaleString()} gal (${ordObj.required_trailer_subtype || 'Food Grade'})`
                    : ordObj.required_trailer_type === 'Grain'
                      ? `${Number(ordObj.weight_lbs || 0).toLocaleString()} lbs · ${Number(ordObj.volume_cuft || 0).toLocaleString()} cu ft · <span class="badge badge-warn" style="font-size:0.7rem;">Dedicated</span>`
                      : `${Number(ordObj.weight_lbs || 0).toLocaleString()} lbs · ${Number(ordObj.volume_cuft || 0).toLocaleString()} cu ft · ${Number(ordObj.pallet_count || 0)} plt${ordObj.required_trailer_type === 'Reefer' ? ` · <span class="badge badge-info" style="font-size:0.7rem;">${ordObj.temp_mode || 'Chilled'}</span>` : ''}${ordObj.dedicated_only ? ' · <span class="badge badge-warn" style="font-size:0.7rem;">Dedicated</span>' : ''}`;
                return `<tr>
                  <td><strong>${os.load_id}</strong></td>
                  <td>${commodity}</td>
                  <td>${cargoTxt}</td>
                  <td>${os.origin_terminal} → ${os.destination_terminal}</td>
                  <td><span class="badge ${st.badgeCls}">${st.label}</span></td>
                  <td>${st.pct}%</td>
                  <td style="${isLate ? 'color:var(--danger);font-weight:600;' : ''}">${formatSimClock(liveEtaMin)} / ${formatSimClock(os.deadline_min)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`
      : `<div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>Tractor</th><th>Live Phase</th><th>Trailer</th>${isFreight ? '<th>Orders</th>' : ''}<th>Progress</th><th>Next Milestone</th></tr></thead>
            <tbody>
              ${tractorRows.map(({ tNum, st, liveRoad, closureSt }) => {
                const badgeHtml = closureSt?.status === 'detouring'
                  ? `<span class="badge ${st.badgeCls}">${st.label}</span> <span class="badge badge-warn" style="margin-left:4px;">Detouring</span>`
                  : closureSt?.status === 'holding'
                    ? `<span class="badge badge-warn">Holding</span>`
                    : closureSt?.status === 'trapped'
                      ? `<span class="badge badge-danger">Trapped</span>`
                      : `<span class="badge ${st.badgeCls}">${st.label}</span>`;
                const subNote = closureSt
                  ? `${closureSt.highway} (${closureSt.direction}) · ${closureSt.reason}${closureSt.end_min != null ? ` · Est. ${formatSimClock(closureSt.end_min, false)}` : ''}`
                  : (liveRoad?.pos?.text || '');
                const wxLine = liveRoad?.weatherText ? `<div class="muted" style="font-size:11px;margin-top:2px;">Weather: ${escapeHtml(liveRoad.weatherText)}</div>` : '';
                return `<tr>
                <td><strong>${tNum}</strong></td>
                <td>${badgeHtml}${subNote ? `<div class="muted" style="font-size:11px;margin-top:3px;">${escapeHtml(subNote)}</div>` : ''}${wxLine}</td>
                <td>${st.trailer || '<span class="muted">None</span>'}</td>
                ${isFreight ? `<td>${st.orders && st.orders.length > 0 ? st.orders.join(', ') : '<span class="muted">—</span>'}</td>` : ''}
                <td>${st.pct}%</td>
                <td class="muted">${st.phase === 'Done' ? 'Completed' : formatDurationShort(liveRoad?.remMin ?? st.remaining_min)}</td>
              </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;

    const cancellable = canCancelActiveDispatch(plan, simTime);
    const cancelBtnHtml = cancellable
      ? `<button type="button" class="btn btn-danger btn-sm active-cancel-btn" data-plan="${plan.plan_code}">Cancel Dispatch</button>`
      : '';
    const toggleHtml = isFreight
      ? `<div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn btn-sm ${viewMode === 'tractor' ? 'btn-primary' : 'btn-secondary'} active-view-toggle" data-plan="${plan.plan_code}" data-view="tractor">By Tractor</button>
          <button type="button" class="btn btn-sm ${viewMode === 'order' ? 'btn-primary' : 'btn-secondary'} active-view-toggle" data-plan="${plan.plan_code}" data-view="order">By Order</button>
        </div>`
      : '';

    return `
      <div class="card" style="background:rgba(255,255,255,0.02);border-color:var(--border);margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <strong>${plan.plan_code}</strong>
            <span class="badge ${isFreight ? 'badge-info' : 'badge-warn'}" style="margin-left:6px;">${plan.plan_kind}</span>
            <span class="muted" style="margin-left:8px;font-size:12px;">${countsText || 'In Progress'}</span>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <span class="muted" style="font-size:12px;">ETA: <strong>${formatSimClock(endAt)}</strong> (${formatDurationShort(remainingMin)} left) · <strong>${overallPct}%</strong></span>
            ${cancelBtnHtml}
            ${toggleHtml}
          </div>
        </div>
        <div class="active-progress-track">
          <div class="active-progress-fill" style="width:${overallPct}%;"></div>
        </div>
        ${bodyHtml}
      </div>
    `;
  }).join('');
}

function bindActiveToggles(container, ctx) {
  container.querySelectorAll('.active-view-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.plan;
      const mode = btn.dataset.view;
      if (code && (mode === 'tractor' || mode === 'order')) {
        activeCardViewMode[code] = mode;
        refreshActiveDispatchesPanel(container, ctx);
      }
    });
  });
  container.querySelectorAll('.active-cancel-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.plan;
      if (!code) return;
      try {
        ctx.repo.cancelActiveDispatch(code);
        ctx.showBanner(`Cancelled ${code}. Equipment released and orders returned to Open.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}

export function refreshActiveDispatchesPanel(container, ctx) {
  if (!container) return;
  const countEl = container.querySelector('#activeModeCount');
  if (countEl) countEl.textContent = String((ctx.repo.state.active_dispatches || []).length);
  if (opsMode !== 'active') return;
  const box = container.querySelector('#activeDispatchesBox');
  if (!box) return;
  box.innerHTML = buildActiveDispatchesInnerHtml(ctx);
  bindActiveToggles(container, ctx);
}

function renderActiveDispatchesMode(container, ctx, modeSwitcher, historyRows) {
  container.innerHTML = `
    ${modeSwitcher}
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <h2 style="margin:0;">Active Dispatches</h2>
        <span class="muted" style="font-size:12px;">Live view updates automatically with the global simulation clock in the top header.</span>
      </div>
      <div id="activeDispatchesBox">${buildActiveDispatchesInnerHtml(ctx)}</div>
    </div>
    <details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;user-select:none;">Completed Dispatch History (${ctx.repo.state.dispatch_history.length})</summary>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Plan</th><th>Status</th><th>Legs</th><th>Late Orders</th><th>Revenue</th><th>Driver Cost</th><th>Fuel Cost</th><th>Est. Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="8" class="muted">No completed dispatches yet.</td></tr>'}</tbody>
        </table>
      </div>
    </details>
  `;

  initMap(container.querySelector('#opsMap'), ctx);
  bindActiveToggles(container, ctx);

  container.querySelector('#modeFreightBtn')?.addEventListener('click', () => {
    opsMode = 'freight';
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeRepoBtn')?.addEventListener('click', () => {
    opsMode = 'reposition';
    if (repoLegs.length === 0) {
      const firstTrk = ctx.repo.state.equipment_units.find((u) => u.category === 'tractor' && u.status === 'Available');
      const altTerm = ctx.terminals.find((t) => t.code !== firstTrk?.current_terminal)?.code || ctx.terminals[0]?.code || 'SD';
      repoLegs = [{ tractor_unit_id: firstTrk?.id || '', trailer_unit_id: '', destination_terminal: altTerm }];
    }
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeActiveBtn')?.addEventListener('click', () => {
    opsMode = 'active';
    renderOperationsView(container, ctx);
  });
}
