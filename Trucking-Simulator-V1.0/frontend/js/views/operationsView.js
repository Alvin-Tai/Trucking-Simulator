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
        <td>${formatUsd(o.revenue_usd)}</td>
        <td><button class="btn btn-danger btn-sm delete-order-btn" data-id="${o.id}">Delete</button></td>
      </tr>`
    )
    .join('');

  const planHtml = currentPlan ? renderPlanPanel(currentPlan) : '<p class="muted">Add one or more open orders, then click <strong>Run Dispatch Optimizer</strong>.</p>';

  const historyRows = ctx.repo.state.dispatch_history
    .slice(0, 10)
    .map(
      (p) => `
      <tr>
        <td><strong>${p.plan_code}</strong></td>
        <td><span class="badge badge-info">${p.solver_status}</span></td>
        <td>${p.trips.length}</td>
        <td>${formatUsd(p.total_revenue_usd)}</td>
        <td>${formatUsd(p.total_driver_cost_usd)}</td>
        <td>${formatUsd(p.total_fuel_cost_usd)}</td>
        <td><strong>${formatUsd(p.total_estimated_profit_usd)}</strong></td>
      </tr>`
    )
    .join('');

  container.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <h2>Lower 48 Map &amp; California Terminals</h2>
        <div id="opsMap" class="map-box"></div>
        <p class="muted" style="margin-top:8px;">Highway distances use the verified offline California 5-terminal matrix (straight-line fallback is strictly disabled).</p>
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
          <thead><tr><th>Load ID</th><th>Commodity</th><th>Route (Road Miles)</th><th>Cargo</th><th>Est. Revenue</th><th>Action</th></tr></thead>
          <tbody>${orderRows || '<tr><td colspan="6" class="muted">No open orders yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Trailer Allocation &amp; Dispatch Result</h2>
      <div id="planContainer">${planHtml}</div>
    </div>

    <div class="card">
      <h3>Completed Dispatch History (Immutable Cost Snapshots)</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Plan</th><th>Solver Status</th><th>Legs</th><th>Revenue</th><th>Driver Cost</th><th>Fuel Cost</th><th>Est. Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="7" class="muted">No completed dispatches yet.</td></tr>'}</tbody>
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
        required_trailer_type: String(fd.get('required_trailer_type')),
        road_distance_miles: distInfo.distance_miles,
        rate_per_lb_mile: rate,
        revenue_usd: revenue
      });
      ctx.showBanner(`Added ${ord.load_id}: ${origin} → ${dest} (${distInfo.distance_miles} mi road, ${formatUsd(revenue)}).`, 'success');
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
    dispatchWorker = new Worker('js/workers/dispatch-worker.js', { type: 'module' });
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
          ctx.showBanner(`Dispatch finished: ${currentPlan.solver_status} (${currentPlan.iterations} iterations, profit ${formatUsd(currentPlan.total_estimated_profit_usd)}).`, 'success');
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
    ctx.showBanner(`Saved ${saved.plan_code}. Equipment positions and immutable cost snapshots updated.`, 'success');
    ctx.renderAll();
  });
}

function renderPlanPanel(plan) {
  const allocRows = plan.allocations
    .map((a) => {
      const tags = [];
      if (a.is_pdp) tags.push('<span class="badge badge-info">PDP</span>');
      else if (a.is_multi_stop) tags.push('<span class="badge badge-info">Multi-Stop</span>');
      if (a.reservation_note) tags.push(`<span class="badge badge-warn">${a.reservation_note}</span>`);
      return `
      <tr>
        <td>${a.load_id}</td>
        <td><strong>${a.trailer_unit_number}</strong> ${tags.join(' ')}</td>
        <td>${a.origin_terminal} → ${a.destination_terminal}</td>
        <td>${a.weight_lbs.toLocaleString()} lbs / ${a.volume_cuft.toLocaleString()} cu ft / ${a.pallet_count} plt</td>
      </tr>`;
    })
    .join('');

  const tripRows = plan.trips
    .map((t) => {
      const legType = t.leg_type || (t.is_empty_reposition ? (t.trailer_unit_id ? 'Empty' : 'Bobtail') : 'Loaded');
      let equipLabel = `${t.tractor_unit_number} + ${t.trailer_unit_number}`;
      let milesLabel = `${t.loaded_miles} mi (Loaded)`;
      if (legType === 'Bobtail') {
        equipLabel = `${t.tractor_unit_number} <span class="badge badge-warn">Bobtail</span>`;
        milesLabel = `${t.empty_miles} mi (Bobtail)`;
      } else if (legType === 'Empty') {
        equipLabel = `${t.tractor_unit_number} + ${t.trailer_unit_number} <span class="badge badge-warn">Empty</span>`;
        milesLabel = `${t.empty_miles} mi (Empty)`;
      } else if (t.is_multi_stop || t.is_pdp) {
        const legTags = [];
        if (t.pickup_ids && t.pickup_ids.length > 0 && t.is_pdp) {
          legTags.push(`<span class="badge badge-ok">Pick: ${t.pickup_ids.join(', ')}</span>`);
        }
        if (t.order_ids && t.order_ids.length > 0) {
          legTags.push(`<span class="badge badge-info">Drop: ${t.order_ids.join(', ')}</span>`);
        }
        equipLabel = `${t.tractor_unit_number} + ${t.trailer_unit_number} ${legTags.join(' ')}`;
        milesLabel = `${t.loaded_miles} mi (Loaded)`;
      }
      const profitColor = t.economics.estimated_profit_usd < 0 ? 'color:var(--danger);' : '';
      return `
      <tr>
        <td>#${t.sequence_no}</td>
        <td>${equipLabel}</td>
        <td>${t.origin_terminal} → ${t.destination_terminal}</td>
        <td>${milesLabel}</td>
        <td>${formatUsd(t.economics.revenue_usd)}</td>
        <td>${formatUsd(t.economics.driver_cost_usd)}</td>
        <td>${formatUsd(t.economics.fuel_cost_usd)}</td>
        <td style="${profitColor}"><strong>${formatUsd(t.economics.estimated_profit_usd)}</strong></td>
      </tr>`;
    })
    .join('');

  return `
    <div class="kpi-row">
      <div class="kpi"><div class="label">Solver Status</div><div class="val">${plan.solver_status}</div></div>
      <div class="kpi"><div class="label">Total Revenue</div><div class="val">${formatUsd(plan.total_revenue_usd)}</div></div>
      <div class="kpi"><div class="label">Driver Cost</div><div class="val">${formatUsd(plan.total_driver_cost_usd)}</div></div>
      <div class="kpi"><div class="label">Fuel Cost</div><div class="val">${formatUsd(plan.total_fuel_cost_usd)}</div></div>
      <div class="kpi"><div class="label">Estimated Profit</div><div class="val" style="color:${plan.total_estimated_profit_usd < 0 ? 'var(--danger)' : 'var(--success)'};">${formatUsd(plan.total_estimated_profit_usd)}</div></div>
    </div>
    <p class="muted">Algorithm: ${plan.algorithm_name} · Iterations: ${plan.iterations || 1}${plan.stopped_by_user ? ' · Stopped by user (best feasible retained)' : ''}</p>
    <h4>Trailer Allocation Manifest</h4>
    <div class="table-wrap"><table><thead><tr><th>Load</th><th>Trailer</th><th>Lane</th><th>Allocated Cargo</th></tr></thead><tbody>${allocRows}</tbody></table></div>
    <h4 style="margin-top:12px;">Dispatched Trips</h4>
    <div class="table-wrap"><table><thead><tr><th>#</th><th>Equipment</th><th>Route</th><th>Actual Miles</th><th>Revenue</th><th>Driver</th><th>Fuel</th><th>Profit</th></tr></thead><tbody>${tripRows}</tbody></table></div>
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
