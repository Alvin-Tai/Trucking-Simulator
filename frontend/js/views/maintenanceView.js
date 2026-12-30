import { formatSimClock, formatDurationShort } from '../services/clockService.js';

export function getPmStatus(unit, settings = {}) {
  const odo = Number(unit.odometer_miles) || 0;
  const lastPm = Number(unit.last_pm_miles) || 0;
  const sincePm = Math.max(0, Math.round((odo - lastPm) * 10) / 10);
  const isTractor = unit.category === 'tractor';
  const warn = Number(isTractor ? (settings.tractor_pm_warn_miles ?? 25000) : (settings.trailer_pm_warn_miles ?? 30000));
  const overdue = Number(isTractor ? (settings.tractor_pm_overdue_miles ?? 30000) : (settings.trailer_pm_overdue_miles ?? 40000));

  let status = 'OK';
  let badgeCls = 'badge-ok';
  if (overdue > 0 && sincePm >= overdue) {
    status = 'PM Overdue';
    badgeCls = 'badge-err';
  } else if (warn > 0 && sincePm >= warn) {
    status = 'PM Due Soon';
    badgeCls = 'badge-warn';
  }
  return { odo, lastPm, sincePm, warn, overdue, status, badgeCls };
}

export function getTruPmStatus(unit, settings = {}) {
  if (unit.trailer_type !== 'Reefer') return null;
  const hrs = Number(unit.tru_engine_hours) || 0;
  const lastHrs = Number(unit.last_tru_pm_hours) || 0;
  const sinceHrs = Math.max(0, Math.round((hrs - lastHrs) * 10) / 10);
  const warn = Number(settings.tru_pm_warn_hours ?? 1500);
  const overdue = Number(settings.tru_pm_overdue_hours ?? 2000);

  let status = 'TRU OK';
  let badgeCls = 'badge-ok';
  if (overdue > 0 && sinceHrs >= overdue) {
    status = 'TRU Overdue';
    badgeCls = 'badge-err';
  } else if (warn > 0 && sinceHrs >= warn) {
    status = 'TRU Due Soon';
    badgeCls = 'badge-warn';
  }
  return { hrs, lastHrs, sinceHrs, warn, overdue, status, badgeCls };
}

function buildMaintBayStatusHtml(u, simNow) {
  if (u.active_maintenance) {
    const start = Number(u.active_maintenance.started_at_min || 0);
    const end = Number(u.active_maintenance.end_at_min || start);
    const span = Math.max(1, end - start);
    const pct = Math.min(100, Math.max(0, Math.round(((simNow - start) / span) * 100)));
    const rem = Math.max(0, end - simNow);
    const label = u.active_maintenance.service_mode === 'tru_service' ? 'TRU Servicing' : 'Servicing';
    return `
      <div>
        <span class="badge badge-info">${label} · ${pct}%</span>
        <span class="muted" style="font-size:12px;margin-left:6px;">${formatDurationShort(rem)} left · ETA ${formatSimClock(end)}</span>
      </div>
      <div class="active-progress-track" style="max-width:220px;">
        <div class="active-progress-fill" style="width:${pct}%;"></div>
      </div>
    `;
  }
  if (u.maintenance_completed && u.tru_service_completed) {
    return '<span class="badge badge-ok">PM &amp; TRU Complete · Ready to Release</span>';
  }
  if (u.tru_service_completed) {
    return '<span class="badge badge-ok">TRU Complete · Ready to Release</span>';
  }
  if (u.maintenance_completed) {
    return '<span class="badge badge-ok">PM Complete · Ready to Release</span>';
  }
  return '<span class="badge badge-warn">Waiting for Service</span>';
}

export function refreshMaintenanceLivePanel(container, ctx) {
  if (!container) return;
  const simNow = ctx.repo.state.sim_clock?.sim_time_min || 0;
  for (const u of ctx.repo.state.equipment_units || []) {
    if (u.status !== 'Maintenance') continue;
    const cell = container.querySelector(`[data-maint-live="${u.id}"]`);
    if (cell) cell.innerHTML = buildMaintBayStatusHtml(u, simNow);
  }
}

export function renderMaintenanceView(container, ctx) {
  const units = ctx.repo.state.equipment_units || [];
  const availableUnits = units.filter((u) => u.status === 'Available');
  const inMaintUnits = units.filter((u) => u.status === 'Maintenance');
  const records = ctx.repo.state.maintenance_records || [];
  const s = ctx.repo.state.settings || {};
  const simNow = ctx.repo.state.sim_clock?.sim_time_min || 0;
  const skirtStock = (ctx.repo.state.parts_inventory || []).filter(
    (p) => p.part_type === 'Side Skirt' && (p.quantity || 0) > 0
  );

  const addOptions = availableUnits
    .map((u) => {
      const pm = getPmStatus(u, s);
      const pmTag = pm.status !== 'OK' ? ` [${pm.status}]` : '';
      const tru = getTruPmStatus(u, s);
      const truTag = tru && tru.status !== 'TRU OK' ? ` [${tru.status}]` : '';
      return `<option value="${u.id}">${u.unit_number} (${u.category.toUpperCase()} · ${u.current_terminal} · ${Math.round(pm.odo).toLocaleString()} mi${pmTag}${truTag}) — ${u.year} ${u.manufacturer} ${u.model_name}</option>`;
    })
    .join('');

  const maintRows = inMaintUnits
    .map((u) => {
      const isTractor = u.category === 'tractor';
      const isReefer = u.trailer_type === 'Reefer';
      const isBusy = Boolean(u.active_maintenance);
      const pm = getPmStatus(u, s);
      const tru = getTruPmStatus(u, s);
      const pmDur = isTractor ? Number(s.tractor_pm_minutes ?? 180) : Number(s.trailer_pm_minutes ?? 120);
      const pmCost = isTractor ? Number(s.tractor_pm_cost_usd ?? 450) : Number(s.trailer_pm_cost_usd ?? 250);
      const truDur = Number(s.tru_pm_minutes ?? 120);
      const truCost = Number(s.tru_pm_cost_usd ?? 350);

      const lastSvc = u.last_service_at
        ? new Date(u.last_service_at).toLocaleString()
        : 'Never';
      const lastTru = isReefer && u.last_tru_service_at
        ? new Date(u.last_tru_service_at).toLocaleString()
        : (isReefer ? 'Never' : '');

      const isSkirtEligible = u.category === 'trailer' && ['Dry Van', 'Reefer'].includes(u.trailer_type);
      let aeroHtml = '';
      if (isSkirtEligible && !isBusy) {
        if (u.has_side_skirt) {
          aeroHtml = `<button class="btn btn-secondary btn-sm remove-skirt-btn" data-id="${u.id}">Remove Skirt</button>`;
        } else if (skirtStock.length > 0) {
          const opts = skirtStock
            .map((p) => `<option value="${p.part_code}">${p.manufacturer} ${p.model_name} (Qty: ${p.quantity})</option>`)
            .join('');
          aeroHtml = `
            <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-top:4px;">
              <select class="skirt-select" data-id="${u.id}" style="font-size:0.8rem;padding:3px 6px;">${opts}</select>
              <button class="btn btn-primary btn-sm install-skirt-btn" data-id="${u.id}">Install Skirt</button>
            </div>`;
        } else {
          aeroHtml = `<span class="muted" style="font-size:12px;">No skirts in stock</span>`;
        }
      }
      const skirtBadge = u.has_side_skirt ? ' <span class="badge badge-ok">Skirted</span>' : '';

      const meterHtml = `
        <div><strong>${pm.odo.toLocaleString(undefined, { maximumFractionDigits: 1 })} mi</strong> <span class="badge ${pm.badgeCls}">${pm.status}</span></div>
        <div class="muted" style="font-size:11px;">Since PM: ${pm.sincePm.toLocaleString(undefined, { maximumFractionDigits: 1 })} / ${pm.overdue.toLocaleString()} mi</div>
        ${tru ? `
          <div style="margin-top:4px;"><strong>${tru.hrs.toLocaleString(undefined, { maximumFractionDigits: 1 })} TRU hrs</strong> <span class="badge ${tru.badgeCls}">${tru.status}</span></div>
          <div class="muted" style="font-size:11px;">Since TRU svc: ${tru.sinceHrs.toLocaleString(undefined, { maximumFractionDigits: 1 })} / ${tru.overdue.toLocaleString()} hrs</div>
        ` : ''}
      `;

      return `
      <tr>
        <td>
          <strong>${u.unit_number}</strong>${skirtBadge}
          <div class="muted" style="font-size:12px;">${u.year} ${u.manufacturer} ${u.model_name}${u.has_side_skirt && u.side_skirt_name ? ` · ${u.side_skirt_name}` : ''}</div>
        </td>
        <td><span class="badge badge-info">${u.category.toUpperCase()}${u.cab_type ? ' · ' + u.cab_type : u.trailer_type ? ' · ' + u.trailer_type + (u.trailer_subtype ? ' · ' + u.trailer_subtype : '') : ''}</span></td>
        <td><strong>${u.current_terminal}</strong></td>
        <td>${meterHtml}</td>
        <td data-maint-live="${u.id}">${buildMaintBayStatusHtml(u, simNow)}</td>
        <td class="muted" style="font-size:12px;">
          <div>PM: ${lastSvc}</div>
          ${isReefer ? `<div>TRU: ${lastTru}</div>` : ''}
        </td>
        <td>
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start;">
            ${!isBusy ? `<button class="btn btn-primary btn-sm run-maint-btn" data-id="${u.id}" data-mode="pm">Run PM Service (${formatDurationShort(pmDur)} · $${pmCost})</button>` : ''}
            ${(!isBusy && isReefer) ? `<button class="btn btn-primary btn-sm run-maint-btn" data-id="${u.id}" data-mode="tru_service">Run TRU Service (${formatDurationShort(truDur)} · $${truCost})</button>` : ''}
            ${aeroHtml}
            <button class="btn btn-secondary btn-sm remove-maint-btn" data-id="${u.id}" ${isBusy ? 'disabled title="Wait for service to complete"' : ''}>Remove</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  const histRows = records
    .slice(0, 20)
    .map((r) => {
      const meter = r.service_mode === 'tru_service' && r.tru_hours_at_service != null
        ? `${Number(r.tru_hours_at_service).toLocaleString()} TRU hrs`
        : r.odometer_at_service != null
          ? `${Number(r.odometer_at_service).toLocaleString()} mi`
          : '—';
      return `
      <tr>
        <td><strong>${r.unit_number}</strong></td>
        <td>${r.category.toUpperCase()}</td>
        <td>${r.terminal}</td>
        <td>${escapeHtml(r.service_type)}</td>
        <td class="muted">${meter}</td>
        <td><span class="badge badge-ok">${r.status}</span></td>
        <td class="muted">${formatDurationShort(r.duration_min)} / $${Number(r.cost_usd || 0).toFixed(2)}</td>
        <td class="muted">${new Date(r.completed_at).toLocaleString()}</td>
      </tr>`;
    })
    .join('');

  container.innerHTML = `
    <div class="card">
      <h2>Maintenance &amp; Inspection Bay</h2>
      <p class="muted">Real odometer mileage and Reefer TRU engine hours accumulate automatically as dispatches complete. Timed <strong>PM Service</strong> and separate <strong>TRU Service</strong> run on the Global Simulation Clock and stay locked until you manually click <strong>Remove</strong>. PM badges are informational only — vehicles are never locked out or broken down in this version. Eligible <strong>Dry Van / Reefer</strong> trailers can also install or remove Side Skirts while idle in the bay.</p>
      <form id="addMaintForm" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:12px;">
        <label class="field" style="flex:1;min-width:260px;">Select Available Vehicle (Tractor / Trailer)
          <select name="unit_id" ${availableUnits.length === 0 ? 'disabled' : ''}>
            ${addOptions || '<option value="">No available vehicles to add</option>'}
          </select>
        </label>
        <button type="submit" class="btn btn-primary" ${availableUnits.length === 0 ? 'disabled' : ''}>Add to Maintenance</button>
      </form>
    </div>

    <div class="card">
      <h3>Vehicles in Maintenance (${inMaintUnits.length})</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit</th><th>Category</th><th>Terminal</th><th>Meters / PM Status</th><th>Bay Status</th><th>Last Serviced</th><th>Actions</th></tr></thead>
          <tbody>${maintRows || '<tr><td colspan="7" class="muted">No vehicles currently in Maintenance.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Service &amp; Inspection History (${records.length})</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit</th><th>Category</th><th>Terminal</th><th>Service Type</th><th>Meter Reading</th><th>Status</th><th>Time / Cost</th><th>Completed</th></tr></thead>
          <tbody>${histRows || '<tr><td colspan="8" class="muted">No maintenance records yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector('#addMaintForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const unitId = Number(new FormData(e.target).get('unit_id'));
    if (!unitId) return;
    try {
      const unit = ctx.repo.addUnitToMaintenance(unitId);
      if (typeof ctx.clearOpsPreviews === 'function') ctx.clearOpsPreviews();
      ctx.showBanner(`${unit.unit_number} added to Maintenance. Status updated and excluded from all dispatches.`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
  });

  container.querySelectorAll('.run-maint-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode || 'pm';
      try {
        const res = ctx.repo.runUnitMaintenance(Number(btn.dataset.id), mode);
        if (res.status === 'In Progress') {
          ctx.showBanner(`Started ${res.service_type} for ${res.unit_number} (${formatDurationShort(res.duration_min)} · $${Number(res.cost_usd || 0).toFixed(2)}, ETA ${formatSimClock(res.end_at_min)}). Vehicle stays locked until finished and manually released.`, 'info');
        } else {
          ctx.showBanner(`${res.service_type} completed immediately for ${res.unit_number} ($${Number(res.cost_usd || 0).toFixed(2)}). Vehicle remains in Maintenance until removed.`, 'success');
        }
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.install-skirt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const sel = container.querySelector(`.skirt-select[data-id="${id}"]`);
      if (!sel?.value) return;
      try {
        const { unit } = ctx.repo.installSideSkirt(id, sel.value);
        ctx.showBanner(`Installed ${unit.side_skirt_name} on ${unit.unit_number}. Fuel bonus: +${((unit.skirt_fuel_bonus_pct || 0) * 100).toFixed(1)}%, added weight: +${unit.skirt_weight_lbs} lbs.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.remove-skirt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      try {
        const { unit } = ctx.repo.removeSideSkirt(id);
        ctx.showBanner(`Removed Side Skirt from ${unit.unit_number} and returned it to Parts Inventory.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.remove-maint-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      try {
        const unit = ctx.repo.removeUnitFromMaintenance(Number(btn.dataset.id));
        ctx.showBanner(`${unit.unit_number} removed from Maintenance and restored to Available.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
