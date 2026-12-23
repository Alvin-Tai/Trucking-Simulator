import { formatMinutes } from '../services/engineService.js';

let leafletMap = null;
let currentPlan = null;
let dispatchWorker = null;
let activeJobId = 0;

function formatUsd(val) {
  const num = Number(val) || 0;
  return num < 0 ? `-$${Math.abs(num).toFixed(2)}` : `$${num.toFixed(2)}`;
}

export function renderOperationsView(container, ctx) {
  const s = ctx.repo.state.settings;
  const openOrders = ctx.repo.state.freight_orders.filter((o) => o.status === 'Open');
  const termOpts = ctx.terminals.map((t) => `<option value="${t.code}">${t.code} — ${t.name}</option>`).join('');

  const orderRows = openOrders
    .map(
      (o) => `
      <tr>
        <td><strong>${o.load_id}</strong></td>
        <td>${o.commodity}</td>
        <td>${o.origin_terminal} → ${o.destination_terminal} (${o.road_distance_miles} mi)</td>
        <td>${o.weight_lbs.toLocaleString()} lbs · ${o.volume_cuft.toLocaleString()} cu ft · ${o.pallet_count} plt</td>
        <td>${Number(o.due_in_hours || 24)}h</td>
        <td>${formatUsd(o.revenue_usd)}</td>
        <td><button class="btn btn-danger btn-sm delete-order-btn" data-id="${o.id}">Delete</button></td>
      </tr>`
    )
    .join('');

  const planHtml = currentPlan
    ? renderPlanPanel(currentPlan)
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

  container.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <h2>Lower 48 Map &amp; California Terminals</h2>
        <div id="opsMap" class="map-box"></div>
        <p class="muted" style="margin-top:8px;">Highway distances use the verified offline California 5-terminal matrix (straight-line fallback is strictly disabled). Effective speed: <strong>${s.avg_speed_mph || 45} mph</strong>.</p>
      </div>

      <div class="card">
        <h2>Create Freight Order</h2>
        <form id="orderForm" class="form-grid">
          <label class="field">Load ID (optional)
            <input name="load_id" placeholder="Auto LD-XXXX" />
          </label>
          <label class="field">Commodity
            <input name="commodity" value="General Dry Freight" required />
          </label>
          <label class="field">Origin Terminal
            <select name="origin_terminal">${termOpts}</select>
          </label>
          <label class="field">Destination Terminal
            <select name="destination_terminal">
              ${ctx.terminals.map((t, i) => `<option value="${t.code}" ${i === 1 ? 'selected' : ''}>${t.code} — ${t.name}</option>`).join('')}
            </select>
          </label>
          <label class="field">Weight (lbs)
            <input name="weight_lbs" type="number" min="1" value="20000" required />
          </label>
          <label class="field">Volume (cu ft)
            <input name="volume_cuft" type="number" min="1" value="1500" required />
          </label>
          <label class="field">Pallet Count (48x40)
            <input name="pallet_count" type="number" min="0" value="10" required />
          </label>
          <label class="field">Delivery Deadline (hours)
            <input name="due_in_hours" type="number" min="0.5" step="0.5" value="24" required />
          </label>
          <label class="field">Trailer Type
            <select name="required_trailer_type"><option value="Dry Van">Dry Van</option></select>
          </label>
          <div style="grid-column: 1 / -1; margin-top: 6px;">
            <button type="submit" class="btn btn-primary">Add Order (Rate $${s.default_rate_per_lb_mile}/lb/mi)</button>
          </div>
        </form>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <h2 style="margin:0;">Open Freight Orders (${openOrders.length})</h2>
        <div class="row-actions">
          <button id="runDispatchBtn" class="btn btn-primary" ${openOrders.length === 0 ? 'disabled' : ''}>Run Dispatch Optimizer</button>
          <button id="stopDispatchBtn" class="btn btn-secondary" disabled>Stop Optimization</button>
          <button id="commitPlanBtn" class="btn btn-primary" ${currentPlan ? '' : 'disabled'}>Complete &amp; Save Dispatch</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Load ID</th><th>Commodity</th><th>Route (Road Miles)</th><th>Cargo</th><th>Deadline</th><th>Est. Revenue</th><th>Action</th></tr></thead>
          <tbody>${orderRows || '<tr><td colspan="7" class="muted">No open orders yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Dispatch Plan &amp; Time Schedule (V2)</h2>
      <div id="planContainer">${planHtml}</div>
    </div>

    <div class="card">
      <h3>Completed Dispatch History (Immutable Cost Snapshots)</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Plan</th><th>Solver Status</th><th>Legs</th><th>Late Orders</th><th>Revenue</th><th>Driver Cost</th><th>Fuel Cost</th><th>Est. Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="8" class="muted">No completed dispatches yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;

  initMap(container.querySelector('#opsMap'), ctx);

  container.querySelector('#orderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const origin = String(fd.get('origin_terminal'));
    const dest = String(fd.get('destination_terminal'));
    const weight = Number(fd.get('weight_lbs'));
    const dueInHours = Number(fd.get('due_in_hours'));
    try {
      const distInfo = ctx.routing.getDistance(origin, dest);
      const rate = ctx.repo.state.settings.default_rate_per_lb_mile;
      const revenue = Math.round((weight * distInfo.distance_miles * rate + Number.EPSILON) * 100) / 100;
      const ord = ctx.repo.addOrder({
        load_id: String(fd.get('load_id') || ''),
        commodity: String(fd.get('commodity') || ''),
        origin_terminal: origin,
        destination_terminal: dest,
        weight_lbs: weight,
        volume_cuft: Number(fd.get('volume_cuft')),
        pallet_count: Number(fd.get('pallet_count')),
        due_in_hours: dueInHours,
        required_trailer_type: String(fd.get('required_trailer_type')),
        road_distance_miles: distInfo.distance_miles,
        rate_per_lb_mile: rate,
        revenue_usd: revenue
      });
      ctx.showBanner(`Added ${ord.load_id}: ${origin} → ${dest} (${distInfo.distance_miles} mi, due in ${dueInHours}h, ${formatUsd(revenue)}).`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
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
        ctx.showBanner(`Deleted open order ${removed.load_id}.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  const runBtn = container.querySelector('#runDispatchBtn');
  const stopBtn = container.querySelector('#stopDispatchBtn');
  const commitBtn = container.querySelector('#commitPlanBtn');

  runBtn?.addEventListener('click', () => {
    const tractors = ctx.repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
    const trailers = ctx.repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.status === 'Available');
    const routeMap = Object.fromEntries(ctx.routing.map.entries());

    if (dispatchWorker) dispatchWorker.terminate();
    dispatchWorker = new Worker('js/workers/dispatch-worker.js?v=2.2.0', { type: 'module' });
    const jobId = ++activeJobId;
    stopBtn.disabled = false;

    dispatchWorker.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.jobId !== jobId) return;
      if (msg.type === 'PROGRESS' || msg.type === 'DONE') {
        currentPlan = msg.result;
        container.querySelector('#planContainer').innerHTML = renderPlanPanel(currentPlan);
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
      orders: openOrders,
      tractors,
      trailers,
      routeMap,
      settings: ctx.repo.state.settings,
      maxIterations: 80
    });
  });

  stopBtn?.addEventListener('click', () => {
    if (dispatchWorker) {
      dispatchWorker.postMessage({ type: 'CANCEL' });
      stopBtn.disabled = true;
    }
  });

  commitBtn?.addEventListener('click', () => {
    if (!currentPlan) return;
    const saved = ctx.repo.recordCompletedDispatch(currentPlan);
    currentPlan = null;
    ctx.showBanner(`Saved ${saved.plan_code}. Equipment moved to final terminals and cost snapshots saved.`, 'success');
    ctx.renderAll();
  });
}

function renderPlanPanel(plan) {
  const lateCount = plan.late_order_count || 0;
  const orderSchedules = plan.order_schedules || [];
  const tractorSchedules = plan.tractor_schedules || [];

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
      const deadlineLabel = `${os.due_in_hours}h (${formatMinutes(os.deadline_min)})`;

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
            <td>${formatMinutes(leg.start_min)} → ${formatMinutes(leg.end_min)}</td>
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
            <td>${formatMinutes(leg.drive_min + (leg.unload_min || 0))}</td>
            <td>${formatMinutes(leg.start_min)} → ${formatMinutes(leg.end_min)}</td>
            <td>${formatMinutes(leg.dest_wait_min || 0)}${leg.preloaded ? ' <span class="badge badge-info" title="Pre-loaded trailer">Pre-load</span>' : ''}</td>
            <td style="${profitColor}"><strong>${formatUsd(profitVal)}</strong></td>
          </tr>`;
        })
        .join('');
    })
    .join('');

  const latePenaltyUsd = Number(plan.late_penalty_usd) || 0;
  const penaltyText = latePenaltyUsd > 0 ? ` · Late Penalty: -${formatUsd(latePenaltyUsd)}` : '';
  const lateBanner = lateCount > 0
    ? `<div class="banner error" style="margin:10px 0;"><strong>Deadline Alert:</strong> ${lateCount} order(s) exceed their delivery deadline (total late: ${formatMinutes(plan.total_late_min || 0)}). Fixed penalty applied: -${formatUsd(latePenaltyUsd)}. Showing best-found fallback plan minimizing total lateness.</div>`
    : '';

  const rejects = plan.recommended_rejects || [];
  const rejectSection = rejects.length > 0
    ? `<div class="banner warn" style="margin:10px 0;">
        <strong>Recommended to Reject (Physically Infeasible — ${rejects.length}):</strong>
        <span class="muted">These orders cannot meet their deadline even with a tractor and trailer already at origin (Load + Direct Drive + Unload &gt; Deadline).</span>
        <ul style="margin:6px 0 0 18px;padding:0;">
          ${rejects.map((r) => `<li><strong>${r.load_id}</strong> (${r.origin_terminal} → ${r.destination_terminal}, ${r.distance_mi} mi): Physical min <strong>${formatMinutes(r.min_physical_min)}</strong> (${r.load_min}m load + ${formatMinutes(r.drive_min)} drive + ${r.unload_min}m unload) vs deadline ${formatMinutes(r.deadline_min)} — short by <strong>${formatMinutes(r.shortfall_min)}</strong></li>`).join('')}
        </ul>
      </div>`
    : '';

  return `
    <div class="kpi-row">
      <div class="kpi"><div class="label">Solver Status</div><div class="val" style="color:${lateCount > 0 ? 'var(--danger)' : 'inherit'};">${plan.solver_status}</div></div>
      <div class="kpi"><div class="label">Late Orders</div><div class="val" style="color:${lateCount > 0 ? 'var(--danger)' : 'var(--success)'};">${lateCount}${lateCount > 0 ? ` (${formatMinutes(plan.total_late_min || 0)})` : ''}</div></div>
      <div class="kpi"><div class="label">Makespan</div><div class="val">${formatMinutes(plan.makespan_min || 0)}</div></div>
      <div class="kpi"><div class="label">Avg Speed</div><div class="val">${plan.avg_speed_mph_used || 45} mph</div></div>
      <div class="kpi"><div class="label">Estimated Profit</div><div class="val" style="color:${plan.total_estimated_profit_usd < 0 ? 'var(--danger)' : 'var(--success)'};">${formatUsd(plan.total_estimated_profit_usd)}</div></div>
    </div>
    ${lateBanner}
    ${rejectSection}
    <p class="muted">Algorithm: ${plan.algorithm_name} · Iterations: ${plan.iterations || 1} · Revenue: ${formatUsd(plan.total_revenue_usd)} · Driver: ${formatUsd(plan.total_driver_cost_usd)} · Fuel: ${formatUsd(plan.total_fuel_cost_usd)}${penaltyText} · Clock starts at t = 0h 00m (Dock: ${plan.base_dock_minutes_used ?? 15}m + ${plan.minutes_per_pallet_used ?? 2}m/plt, Drop &amp; Hook: ${plan.drop_hook_minutes_used ?? 15}m).${plan.stopped_by_user ? ' · Stopped by user (best found retained)' : ''}</p>
    <h4>Order Dispatch Schedule (Order-Centric)</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Order</th><th>Leg Route</th><th>Tractor</th><th>Trailer</th><th>Depart → Arrive</th><th>Deadline</th><th>Slack</th><th>Status</th></tr></thead>
        <tbody>${orderScheduleRows}</tbody>
      </table>
    </div>
    <h4 style="margin-top:14px;">Tractor Movement Schedule (Tractor-Centric)</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Tractor</th><th>Leg Route</th><th>Type</th><th>Trailer</th><th>Orders</th><th>Miles</th><th>Duration</th><th>Depart → Arrive</th><th>Dest Wait / Dock</th><th>Profit</th></tr></thead>
        <tbody>${tractorScheduleRows}</tbody>
      </table>
    </div>
  `;
}

function initMap(mapEl, ctx) {
  if (!mapEl) return;
  if (typeof window.L !== 'undefined') {
    try {
      if (leafletMap) { leafletMap.remove(); leafletMap = null; }
      leafletMap = window.L.map(mapEl).setView([36.2, -119.5], 6);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(leafletMap);
      if (ctx.geoJson) {
        window.L.geoJSON(ctx.geoJson, {
          style: (f) => ({
            color: f.properties?.kind === 'active_state' ? '#38bdf8' : '#475569',
            weight: f.properties?.kind === 'active_state' ? 2 : 1,
            fillOpacity: f.properties?.kind === 'active_state' ? 0.14 : 0.04
          })
        }).addTo(leafletMap);
      }
      for (const t of ctx.terminals) {
        const count = ctx.repo.state.equipment_units.filter((u) => u.current_terminal === t.code && u.status !== 'Archived').length;
        window.L.circleMarker([t.lat, t.lng], {
          radius: t.is_hq ? 9 : 7,
          color: t.is_hq ? '#fbbf24' : '#38bdf8',
          fillOpacity: 0.9
        })
          .addTo(leafletMap)
          .bindPopup(`<strong>${t.code} — ${t.name}</strong><br/>Active Units: ${count}`);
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
