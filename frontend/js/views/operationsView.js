import {
  formatMinutes,
  buildTractorTerminalStops
} from '../services/engineService.js';
import {
  formatSimClock,
  formatDurationShort,
  buildSimDayOptions,
  simAbsMinFromDayHour,
  dayHourFromSimMin
} from '../services/clockService.js';
import { formatUsd, buildStopScheduleRows, getOpsMode, setOpsMode, ensureRepoLegsInitialized } from './ops/opsShared.js';
import { refreshTrafficMapLayers, initMap } from './ops/opsMapLayer.js';
import { refreshLoadBoardPanel, buildLoadBoardCardHtml, setLoadBoardFilter } from './ops/opsLoadBoardPanel.js';
import { renderByDriverTableHtml } from './ops/opsDriverBoardPanel.js';
import { buildByDriverPlanRows } from '../services/driverService.js';
import { clearRepoPreview, renderRepositionMode } from './ops/opsRepositionPanel.js';
import { refreshActiveDispatchesPanel, renderActiveDispatchesMode } from './ops/opsActivePanel.js';

export { refreshLoadBoardPanel, refreshTrafficMapLayers, refreshActiveDispatchesPanel };

let currentPlan = null;
let _lastOpsStateRef = null;
let planOptions = [];
let selectedOptionIdx = 0;
let dispatchWorker = null;
let activeJobId = 0;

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
  clearRepoPreview();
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

  _lastOpsStateRef = ctx.repo.state;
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
  const curMode = getOpsMode();
  const modeSwitcher = `
    <div class="ops-top-row">
      <div class="card" style="margin:0;">
        <h2 style="margin-top:0;">Lower 48 Map &amp; California Terminals</h2>
        <div id="opsMap" class="map-box"></div>
        <p class="muted" style="margin-top:8px;">Highway distances use the verified offline California 8-terminal highway network (straight-line fallback is strictly disabled). Effective speed: <strong>${s.avg_speed_mph || 45} mph</strong>.</p>
      </div>
      <div class="card ops-mode-panel" style="margin:0;">
        <span class="muted" style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;">Operations Mode</span>
        <button id="modeFreightBtn" class="btn ${curMode === 'freight' ? 'btn-primary' : 'btn-secondary'}">Freight Dispatch</button>
        <button id="modeRepoBtn" class="btn ${curMode === 'reposition' ? 'btn-primary' : 'btn-secondary'}">Equipment Repositioning</button>
        <button id="modeActiveBtn" class="btn ${curMode === 'active' ? 'btn-primary' : 'btn-secondary'}">Active Dispatches (<span id="activeModeCount">${activeCount}</span>)</button>
      </div>
    </div>
  `;

  if (curMode === 'reposition') {
    renderRepositionMode(container, ctx, modeSwitcher, historyRows, () => renderOperationsView(container, ctx));
    return;
  }
  if (curMode === 'active') {
    renderActiveDispatchesMode(container, ctx, modeSwitcher, historyRows, () => renderOperationsView(container, ctx));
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
                <span>Pickup Start</span>
                <div style="display:flex;gap:6px;">
                  <select name="pickup_day" id="pickupDaySel" style="flex:1.2;">${pickupDayOptsHtml}</select>
                  <select name="pickup_hour" id="pickupHourSel" style="flex:0.8;">${buildHourOptions(pickupDH.hour)}</select>
                </div>
              </div>
              <div class="field">
                <span>Pickup End</span>
                <div style="display:flex;gap:6px;">
                  <select name="pickup_end_day" id="pickupEndDaySel" style="flex:1.2;">${pickupDayOptsHtml}</select>
                  <select name="pickup_end_hour" id="pickupEndHourSel" style="flex:0.8;">${buildHourOptions(Math.min(23, pickupDH.hour + 2))}</select>
                </div>
              </div>
              <div class="field">
                <span>Delivery Start</span>
                <div style="display:flex;gap:6px;">
                  <select name="due_start_day" id="dueStartDaySel" style="flex:1.2;">${dueDayOptsHtml}</select>
                  <select name="due_start_hour" id="dueStartHourSel" style="flex:0.8;">${buildHourOptions(Math.max(0, dueDH.hour - 2))}</select>
                </div>
              </div>
              <div class="field">
                <span>Delivery End <span class="muted" style="font-weight:400;font-size:11px;">(Quick:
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
    const pickupEndMin = fd.get('pickup_end_day') != null ? simAbsMinFromDayHour(fd.get('pickup_end_day'), fd.get('pickup_end_hour')) : (pickupAtMin + 120);
    const deliveryStartMin = fd.get('due_start_day') != null ? simAbsMinFromDayHour(fd.get('due_start_day'), fd.get('due_start_hour')) : null;
    const deliveryDueMin = simAbsMinFromDayHour(fd.get('due_day'), fd.get('due_hour'));
    if (pickupEndMin < pickupAtMin) {
      ctx.showBanner('Pickup End cannot be earlier than Pickup Start.', 'error');
      return;
    }
    if (deliveryDueMin <= pickupAtMin) {
      ctx.showBanner('Delivery End must be later than Pickup Start.', 'error');
      return;
    }
    if (deliveryStartMin != null && deliveryStartMin > deliveryDueMin) {
      ctx.showBanner('Delivery Start cannot be later than Delivery End.', 'error');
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
        pickup_window_end_min: pickupEndMin,
        delivery_earliest_min: deliveryStartMin != null ? deliveryStartMin : Math.max(pickupAtMin, deliveryDueMin - 120),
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
  bindLbFilter('#lbFilterOrigin', (v) => setLoadBoardFilter('origin', v));
  bindLbFilter('#lbFilterDest', (v) => setLoadBoardFilter('dest', v));
  bindLbFilter('#lbFilterType', (v) => setLoadBoardFilter('type', v));
  bindLbFilter('#lbFilterTemp', (v) => setLoadBoardFilter('temp', v));
  bindLbFilter('#lbFilterWindow', (v) => setLoadBoardFilter('window', v));
  bindLbFilter('#lbFilterMatchPlan', (v) => setLoadBoardFilter('matchPlan', v));
  bindLbFilter('#lbSortBy', (v) => setLoadBoardFilter('sort', v || 'pickup'));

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
    setOpsMode('freight');
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeRepoBtn')?.addEventListener('click', () => {
    setOpsMode('reposition');
    ensureRepoLegsInitialized(ctx);
    renderOperationsView(container, ctx);
  });
  container.querySelector('#modeActiveBtn')?.addEventListener('click', () => {
    setOpsMode('active');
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
        `Earliest pickup for ${farOrders.map((o) => o.load_id).join(', ')} is in ${formatDurationShort(maxWait)}.\nThis dispatch will be saved as Scheduled and only reserve that future time window — assigned tractor(s), trailer(s), and driver(s) stay Available for non-conflicting fill-in runs until 15m before start. Continue?`
      );
      if (!ok) return;
    }
    try {
      const started = ctx.repo.startDispatch(currentPlan, Date.now(), { roadGraph: ctx.roadGraph, terminals: ctx.terminals, routing: ctx.routing });
      currentPlan = null;
      planOptions = [];
      selectedOptionIdx = 0;
      setOpsMode('active');
      const missedList = Array.isArray(started.missed_pickup_orders) ? started.missed_pickup_orders : [];
      if (missedList.length > 0) {
        ctx.showBanner(`Started ${started.plan_code} — Warning: Missed pickup window on ${missedList.map((m) => m.load_id).join(', ')} (penalty $${Number(started.missed_pickup_penalty_usd || 0).toFixed(0)}).`, 'error');
      } else if (started.status === 'Scheduled') {
        ctx.showBanner(`Scheduled ${started.plan_code} (starts ${formatSimClock(started.start_at_min)}). Equipment and driver remain Available until 15m before start.`, 'success');
      } else {
        ctx.showBanner(`Started ${started.plan_code} at ${formatSimClock(started.started_at_min)}. Assigned units are now In Transit.`, 'success');
      }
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
    ${renderByDriverTableHtml(buildByDriverPlanRows(plan.trips || [], _lastOpsStateRef, _lastOpsStateRef?.sim_clock?.sim_time_min || 0))}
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
