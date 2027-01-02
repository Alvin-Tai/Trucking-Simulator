import { getLiveUnitActivity } from '../services/clockService.js';
import { getPmStatus, getTruPmStatus } from './maintenanceView.js';
import { getLiveDriverHosAt, formatHosMinutes } from '../services/hosService.js';
import { getActiveReservedWindows } from '../services/scheduleService.js';
import { assignOtrDriverToTractor, unbindOtrDriver, dismissDriver, updateDriverCode, formatDefaultDriverCode } from '../services/driverService.js';

let fleetMode = 'vehicles'; // 'vehicles' | 'parts' | 'drivers'

export function renderFleetView(container, ctx) {
  const isVehicles = fleetMode === 'vehicles';
  const isParts = fleetMode === 'parts';
  const isDrivers = fleetMode === 'drivers';
  const units = ctx.repo.state.equipment_units;
  const partsInv = ctx.repo.state.parts_inventory || [];
  const history = ctx.repo.state.location_history.slice().reverse();

  const categoryOrder = { tractor: 0, trailer: 1, converter_dolly: 2 };
  const sortedUnits = units.slice().sort((a, b) => {
    const oa = categoryOrder[a.category] ?? 99;
    const ob = categoryOrder[b.category] ?? 99;
    if (oa !== ob) return oa - ob;
    return String(a.unit_number || '').localeCompare(String(b.unit_number || ''), undefined, { numeric: true });
  });

  const rows = sortedUnits
    .map((u) => {
      const cap =
        u.category === 'tractor'
          ? `${u.mpg} MPG`
          : u.trailer_type === 'Tanker'
            ? `${u.max_payload_lbs?.toLocaleString()} lbs · ${(u.max_volume_gal || 0).toLocaleString()} gal`
            : u.trailer_type === 'Grain'
              ? `${u.max_payload_lbs?.toLocaleString()} lbs · ${(u.max_volume_cuft || 0).toLocaleString()} cu ft`
              : u.trailer_type === 'Reefer'
                ? `${u.max_payload_lbs?.toLocaleString()} lbs${u.reefer_fuel_burn_gph != null ? ` · ${u.reefer_fuel_burn_gph} gal/hr` : ''}`
                : `${u.max_payload_lbs?.toLocaleString()} lbs · ${u.max_volume_cuft?.toLocaleString()} cu ft · ${u.max_pallets} plt`;
      const statusBadge = u.status === 'Available' ? 'badge-ok' : u.status === 'Archived' ? 'badge-err' : 'badge-warn';
      const simNow = ctx.repo.state.sim_clock?.sim_time_min || 0;
      const live = getLiveUnitActivity(u, ctx.repo.state.active_dispatches, simNow);
      let liveHtml;
      if (live) {
        liveHtml = `<span class="badge ${live.badgeCls}">${live.text}</span>`;
      } else if (u.status === 'Washing' && u.active_wash) {
        const span = Math.max(1, Number(u.active_wash.end_at_min) - Number(u.active_wash.started_at_min));
        const pct = Math.min(100, Math.max(0, Math.round(((simNow - Number(u.active_wash.started_at_min)) / span) * 100)));
        liveHtml = `<span class="badge badge-info">Washing · ${pct}%</span>`;
      } else if (u.status === 'Washing' && u.wash_mode === 'tank_washout' && u.tank_clean_status === 'Clean') {
        liveHtml = `<span class="badge badge-ok">Wash Complete · Clean</span>`;
      } else if (u.status === 'Washing' && u.wash_mode === 'truck_wash' && u.exterior_wash_completed) {
        liveHtml = `<span class="badge badge-ok">Wash Complete</span>`;
      } else if (u.status === 'Washing') {
        liveHtml = `<span class="badge badge-warn">Waiting to Wash</span>`;
      } else if (u.status === 'Maintenance' && u.active_maintenance) {
        const span = Math.max(1, Number(u.active_maintenance.end_at_min) - Number(u.active_maintenance.started_at_min));
        const pct = Math.min(100, Math.max(0, Math.round(((simNow - Number(u.active_maintenance.started_at_min)) / span) * 100)));
        const lbl = u.active_maintenance.service_mode === 'tru_service' ? 'TRU Servicing' : 'Servicing';
        liveHtml = `<span class="badge badge-info">${lbl} · ${pct}%</span>`;
      } else if (u.status === 'Maintenance' && (u.maintenance_completed || u.tru_service_completed)) {
        liveHtml = `<span class="badge badge-ok">${u.tru_service_completed && !u.maintenance_completed ? 'TRU Complete' : 'PM Complete'}</span>`;
      } else if (u.status === 'Maintenance') {
        liveHtml = `<span class="badge badge-warn">Waiting for Service</span>`;
      } else {
        liveHtml = `<span class="badge ${statusBadge}">${u.status}</span>`;
      }
      const tankBadge = u.trailer_type === 'Tanker' ? (u.tank_clean_status === 'Dirty' ? ' <span class="badge badge-err">Dirty</span>' : ' <span class="badge badge-ok">Clean</span>') : '';
      const truBadge = u.trailer_type === 'Reefer' && u.reefer_unit_label ? ` <span class="badge badge-info">${u.reefer_unit_label}</span>` : '';
      const skirtBadge = u.has_side_skirt ? ' <span class="badge badge-ok">Skirted</span>' : '';
      const pmInfo = getPmStatus(u, ctx.repo.state.settings || {});
      const truInfo = getTruPmStatus(u, ctx.repo.state.settings || {});
      const pmBadge = pmInfo.status !== 'OK' ? ` <span class="badge ${pmInfo.badgeCls}">${pmInfo.status}</span>` : '';
      const truPmBadge = truInfo && truInfo.status !== 'TRU OK' ? ` <span class="badge ${truInfo.badgeCls}">${truInfo.status}</span>` : '';
      const odoColHtml = `
        <div style="font-size:12px;line-height:1.45;white-space:nowrap;">
          <div>Since PM: <strong>${pmInfo.sincePm.toLocaleString(undefined, { maximumFractionDigits: 1 })} mi</strong></div>
          <div class="muted">Total: ${pmInfo.odo.toLocaleString(undefined, { maximumFractionDigits: 1 })} mi</div>
          ${truInfo ? `<div class="muted">TRU: ${truInfo.hrs.toLocaleString(undefined, { maximumFractionDigits: 1 })} hrs</div>` : ''}
        </div>`;
      const reeferMeta = u.trailer_type === 'Reefer' && u.reefer_unit_label
        ? ` · ${u.reefer_unit_brand || ''} ${u.reefer_unit_model || ''}${u.reefer_fuel_tank_gal ? ` (${u.reefer_fuel_tank_gal} gal tank` : ''}${u.reefer_engine_hours != null ? ` · ${u.reefer_engine_hours} hr)` : u.reefer_fuel_tank_gal ? ')' : ''}`
        : '';

      return `
        <tr>
          <td>
            <div class="row-actions" style="align-items:center;">
              <input type="text" class="unit-rename-input" data-id="${u.id}" value="${escapeAttr(u.unit_number)}" style="width:120px;padding:4px 8px;" />
              <button class="btn btn-secondary btn-sm rename-btn" data-id="${u.id}">Save #</button>
            </div>
            <div class="muted" style="margin-top:4px;">${u.year} ${u.manufacturer} ${u.model_name}${reeferMeta}${u.has_side_skirt && u.side_skirt_name ? ` · ${u.side_skirt_name}` : ''}</div>
          </td>
          <td><span class="badge badge-info">${u.category.toUpperCase()}${u.cab_type ? ' · ' + u.cab_type : u.trailer_type ? ' · ' + u.trailer_type + (u.trailer_subtype ? ' · ' + u.trailer_subtype : '') : ''}</span>${truBadge}${skirtBadge}</td>
          <td><code>${u.simulated_vin}</code></td>
          <td>${cap}</td>
          <td>${odoColHtml}</td>
          <td><span data-live-status="${u.id}">${liveHtml}</span>${tankBadge}${pmBadge}${truPmBadge}</td>
          <td>
            <strong>${u.current_terminal}</strong>
          </td>
          <td>
            ${u.status === 'Archived'
              ? '<span class="muted">Archived</span>'
              : u.status === 'Maintenance'
                ? '<span class="muted">In Maintenance</span>'
              : u.status === 'Washing'
                ? '<span class="muted">In Wash</span>'
              : u.status === 'In Transit'
                ? `<span class="muted">In Transit${u.active_plan_code ? ` (${u.active_plan_code})` : ''}</span>`
                : `<button class="btn btn-danger btn-sm archive-btn" data-id="${u.id}">Archive</button>`}
          </td>
        </tr>
      `;
    })
    .join('');

  const partRows = partsInv
    .filter((p) => (p.quantity || 0) > 0)
    .map((p) => {
      const sp = p.specs_snapshot || {};
      const savings = sp.fuel_savings_display || (sp.fuel_bonus_pct ? `${(sp.fuel_bonus_pct * 100).toFixed(1)}%` : '—');
      return `
        <tr>
          <td><strong>${p.manufacturer} ${p.model_name}</strong><div class="muted" style="font-size:12px;">${p.part_code}</div></td>
          <td><span class="badge badge-info">${p.part_type}</span></td>
          <td>${(p.compatible_trailer_types || []).join(', ')}</td>
          <td>${sp.weight_lbs ? `${sp.weight_lbs} lbs` : '—'}</td>
          <td>${savings}</td>
          <td><strong>${p.quantity}</strong></td>
          <td class="muted">${sp.msrp_usd ? `$${Number(sp.msrp_usd).toLocaleString()}` : '—'}</td>
        </tr>
      `;
    })
    .join('');

  const histRows = history
    .slice(0, 25)
    .map(
      (h) => `
      <tr>
        <td>${new Date(h.changed_at).toLocaleString()}</td>
        <td><strong>${h.unit_number}</strong></td>
        <td>${h.from_terminal || '—'} → ${h.to_terminal}</td>
        <td><span class="badge badge-info">${h.reason}</span></td>
        <td class="muted">${h.notes || ''}</td>
      </tr>`
    )
    .join('');

  const simNowDrv = ctx.repo.state.sim_clock?.sim_time_min || 0;
  const drivers = Array.isArray(ctx.repo.state.drivers) ? ctx.repo.state.drivers : [];
  const allTractors = units.filter((u) => u.category === 'tractor');
  const activePlansDrv = ctx.repo.state.active_dispatches || [];
  const driverRows = drivers.map((d) => {
    const hos = getLiveDriverHosAt(d, activePlansDrv, simNowDrv);
    const typeBadge = d.type === 'OTR'
      ? '<span class="badge badge-info">OTR</span>'
      : '<span class="badge badge-ok">Local</span>';
    const statusText = hos.isResting ? 'Resting' : (hos.liveStatus || d.status || 'Available');
    const hasReserved = getActiveReservedWindows(d).length > 0;
    const canModifyDriver = d.status === 'Available' && !hasReserved;
    const stCls = statusText === 'Available' ? 'badge-ok' : statusText === 'Resting' ? 'badge-info' : 'badge-warn';
    const assignedTrk = d.assigned_tractor_id != null
      ? allTractors.find((t) => Number(t.id) === Number(d.assigned_tractor_id))
      : null;

    let assignHtml = '<span class="muted">Slip-Seat (Day Cab)</span>';
    if (d.type === 'OTR') {
      if (assignedTrk) {
        assignHtml = `<strong>${assignedTrk.unit_number}</strong> <button class="btn btn-secondary btn-sm unbind-drv-btn" data-id="${d.id}" ${canModifyDriver ? '' : 'disabled'}>Unbind</button>`;
      } else {
        const eligibleSleepers = allTractors.filter((t) => (
          String(t.cab_type || '').toLowerCase().includes('sleeper')
          && t.current_terminal === d.current_terminal
          && !drivers.some((od) => Number(od.assigned_tractor_id) === Number(t.id))
        ));
        assignHtml = eligibleSleepers.length > 0
          ? `<select class="assign-drv-sel" data-id="${d.id}" style="font-size:12px;"><option value="">Assign Sleeper…</option>${eligibleSleepers.map((t) => `<option value="${t.id}">${t.unit_number} (${t.current_terminal})</option>`).join('')}</select> <button class="btn btn-primary btn-sm assign-drv-btn" data-id="${d.id}">Bind</button>`
          : '<span class="muted">No idle Sleeper at terminal</span>';
      }
    }
    return `<tr>
      <td>
        <div class="row-actions" style="align-items:center;">
          <input type="text" class="drv-code-input" data-id="${d.id}" value="${escapeAttr(d.driver_code || formatDefaultDriverCode(d.id))}" style="width:96px;padding:4px 8px;" />
          <button class="btn btn-secondary btn-sm drv-code-save-btn" data-id="${d.id}">Save #</button>
        </div>
        <div class="muted" style="font-size:11px;margin-top:4px;"><strong>${escapeAttr(d.name)}</strong> · ${d.gender === 'Female' ? 'Female' : 'Male'} · ${d.experience_years} yrs · $${Number(d.driver_cpm || 0).toFixed(2)}/mi</div>
      </td>
      <td>${typeBadge}</td>
      <td><strong>${d.home_terminal}</strong></td>
      <td>${d.current_terminal}</td>
      <td>${assignHtml}</td>
      <td><span data-drv-status="${d.id}"><span class="badge ${stCls}">${statusText}${hos.isResting && hos.activeRestRemainingMin > 0 ? ` · ${formatHosMinutes(hos.activeRestRemainingMin)}` : ''}</span></span></td>
      <td style="font-size:11px;" data-drv-hos="${d.id}">
        <div>11h: <strong>${formatHosMinutes(hos.driveRemMin)}</strong> · 14h: <strong>${formatHosMinutes(hos.windowRemMin)}</strong></div>
        <div class="muted">Break: ${formatHosMinutes(hos.breakRemMin)} · 70h/8d: ${formatHosMinutes(hos.cycleRemMin)}</div>
      </td>
      <td><button class="btn btn-danger btn-sm dismiss-drv-btn" data-id="${d.id}" ${canModifyDriver ? '' : 'disabled'}>Dismiss</button></td>
    </tr>`;
  }).join('');

  const bodyHtml = isVehicles
    ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit # &amp; Model</th><th>Category</th><th>VIN (Simulated)</th><th>Capacity / MPG</th><th>Odometer / TRU</th><th>Status</th><th>Terminal</th><th>Actions</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="8" class="muted">No equipment acquired yet. Visit Dealer to add units.</td></tr>'}</tbody>
        </table>
      </div>`
    : isParts
      ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Part &amp; Code</th><th>Type</th><th>Compatible Trailers</th><th>Weight</th><th>Fuel Savings</th><th>Qty</th><th>Unit Price (Ref)</th></tr></thead>
          <tbody>${partRows || '<tr><td colspan="7" class="muted">No parts in inventory yet. Visit <strong>Dealer → Parts &amp; Accessories</strong> to purchase.</td></tr>'}</tbody>
        </table>
      </div>`
      : `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Driver</th><th>Type</th><th>Home</th><th>Location</th><th>Assigned Tractor</th><th>Status</th><th>HOS Clocks</th><th>Actions</th></tr></thead>
          <tbody>${driverRows || '<tr><td colspan="8" class="muted">No drivers hired yet. Visit <strong>Recruiting</strong> to hire.</td></tr>'}</tbody>
        </table>
      </div>`;

  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
        <h2 style="margin:0;white-space:nowrap;">Fleet Management</h2>
        <div style="display:flex;gap:8px;flex-shrink:0;white-space:nowrap;">
          <button id="fleetVehiclesBtn" class="btn ${isVehicles ? 'btn-primary' : 'btn-secondary'}">Vehicles</button>
          <button id="fleetPartsBtn" class="btn ${isParts ? 'btn-primary' : 'btn-secondary'}">Parts Inventory</button>
          <button id="fleetDriversBtn" class="btn ${isDrivers ? 'btn-primary' : 'btn-secondary'}">Drivers (${drivers.length})</button>
        </div>
      </div>
      <p class="muted" style="margin:8px 0 10px;">
        ${isVehicles
          ? 'Tractors and Trailers have independent locations and statuses. Edit any Unit # inline and click <strong>Save #</strong> anytime. Equipment locations are locked to real dispatches; use <strong>Operations → Equipment Repositioning</strong> to move empty units.'
          : isParts
            ? 'Global company parts inventory. Move an eligible Dry Van / Reefer into <strong>Maintenance</strong> to install or remove Side Skirts.'
            : 'HOS clocks are bound strictly to each driver (11h drive / 14h window / 30m break after 8h / 70h-8d cycle). <strong>Local</strong> drivers slip-seat Day Cabs at their home terminal; <strong>OTR</strong> drivers stay assigned 1:1 to a Sleeper.'}
      </p>
      ${bodyHtml}
    </div>

    ${isVehicles ? `
    <details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;user-select:none;">Equipment Location History (${history.length})</summary>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Timestamp</th><th>Unit</th><th>Move</th><th>Reason</th><th>Notes</th></tr></thead>
          <tbody>${histRows || '<tr><td colspan="5" class="muted">No history entries yet.</td></tr>'}</tbody>
        </table>
      </div>
    </details>` : ''}
  `;

  container.querySelector('#fleetVehiclesBtn')?.addEventListener('click', () => {
    fleetMode = 'vehicles';
    renderFleetView(container, ctx);
  });
  container.querySelector('#fleetPartsBtn')?.addEventListener('click', () => {
    fleetMode = 'parts';
    renderFleetView(container, ctx);
  });
  container.querySelector('#fleetDriversBtn')?.addEventListener('click', () => {
    fleetMode = 'drivers';
    renderFleetView(container, ctx);
  });
  container.querySelectorAll('.unbind-drv-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = unbindOtrDriver(ctx.repo.state, Number(btn.dataset.id));
      if (res.error) return ctx.showBanner(res.error, 'error');
      ctx.repo.persist();
      ctx.showBanner(`Unbound ${res.driver.name}. Reassign at ${res.driver.current_terminal}.`, 'info');
      renderFleetView(container, ctx);
    });
  });
  container.querySelectorAll('.assign-drv-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const sel = container.querySelector(`.assign-drv-sel[data-id="${id}"]`);
      const trkId = Number(sel?.value || 0);
      if (!trkId) return ctx.showBanner('Select a Sleeper tractor first.', 'error');
      const res = assignOtrDriverToTractor(ctx.repo.state, id, trkId);
      if (res.error) return ctx.showBanner(res.error, 'error');
      ctx.repo.persist();
      ctx.showBanner(`Assigned ${res.driver.name} to ${res.tractor.unit_number}.`, 'success');
      renderFleetView(container, ctx);
    });
  });
  container.querySelectorAll('.drv-code-save-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const input = container.querySelector(`.drv-code-input[data-id="${id}"]`);
      const res = updateDriverCode(ctx.repo.state, id, input?.value || '');
      if (res.error) return ctx.showBanner(res.error, 'error');
      ctx.repo.persist();
      ctx.showBanner(`Updated driver code to "${res.driver.driver_code}".`, 'success');
      ctx.renderAll();
    });
  });
  container.querySelectorAll('.dismiss-drv-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = dismissDriver(ctx.repo.state, Number(btn.dataset.id));
      if (res.error) return ctx.showBanner(res.error, 'error');
      ctx.repo.persist();
      ctx.showBanner(`Dismissed ${res.dismissed.name}.`, 'info');
      renderFleetView(container, ctx);
    });
  });

  container.querySelectorAll('.rename-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const input = container.querySelector(`.unit-rename-input[data-id="${id}"]`);
      try {
        const u = ctx.repo.updateUnitNumber(id, input?.value || '');
        ctx.showBanner(`Updated Unit # to "${u.unit_number}".`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.archive-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      try {
        const u = ctx.repo.archiveUnit(id);
        ctx.showBanner(`Archived ${u.unit_number}. History preserved.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}

function escapeAttr(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export function updateFleetLiveCells(container, ctx) {
  if (!container) return;
  if (fleetMode === 'drivers') {
    const activeDispatches = ctx.repo.state.active_dispatches || [];
    const simTimeMin = ctx.repo.state.sim_clock?.sim_time_min || 0;
    for (const d of ctx.repo.state.drivers || []) {
      const hos = getLiveDriverHosAt(d, activeDispatches, simTimeMin);
      const statusCell = container.querySelector(`[data-drv-status="${d.id}"]`);
      if (statusCell) {
        const statusText = hos.isResting ? 'Resting' : (hos.liveStatus || d.status || 'Available');
        const stCls = statusText === 'Available' ? 'badge-ok' : statusText === 'Resting' ? 'badge-info' : 'badge-warn';
        const suffix = hos.isResting && hos.activeRestRemainingMin > 0 ? ` · ${formatHosMinutes(hos.activeRestRemainingMin)}` : '';
        statusCell.innerHTML = `<span class="badge ${stCls}">${statusText}${suffix}</span>`;
      }
      const hosCell = container.querySelector(`[data-drv-hos="${d.id}"]`);
      if (hosCell) {
        hosCell.innerHTML = `<div>11h: <strong>${formatHosMinutes(hos.driveRemMin)}</strong> · 14h: <strong>${formatHosMinutes(hos.windowRemMin)}</strong></div><div class="muted">Break: ${formatHosMinutes(hos.breakRemMin)} · 70h/8d: ${formatHosMinutes(hos.cycleRemMin)}</div>`;
      }
      const canModify = d.status === 'Available' && !hos.isResting && getActiveReservedWindows(d).length === 0;
      const unbindBtn = container.querySelector(`.unbind-drv-btn[data-id="${d.id}"]`);
      if (unbindBtn) unbindBtn.disabled = !canModify;
      const dismissBtn = container.querySelector(`.dismiss-drv-btn[data-id="${d.id}"]`);
      if (dismissBtn) dismissBtn.disabled = !canModify;
    }
    return;
  }
  if (fleetMode !== 'vehicles') return;
  const activeDispatches = ctx.repo.state.active_dispatches || [];
  const simTimeMin = ctx.repo.state.sim_clock?.sim_time_min || 0;
  for (const u of ctx.repo.state.equipment_units) {
    const cell = container.querySelector(`[data-live-status="${u.id}"]`);
    if (!cell) continue;
    const live = getLiveUnitActivity(u, activeDispatches, simTimeMin);
    if (live) {
      cell.innerHTML = `<span class="badge ${live.badgeCls}">${live.text}</span>`;
    } else if (u.status === 'Washing' && u.active_wash) {
      const span = Math.max(1, Number(u.active_wash.end_at_min) - Number(u.active_wash.started_at_min));
      const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - Number(u.active_wash.started_at_min)) / span) * 100)));
      cell.innerHTML = `<span class="badge badge-info">Washing · ${pct}%</span>`;
    } else if (u.status === 'Washing' && u.wash_mode === 'tank_washout' && u.tank_clean_status === 'Clean') {
      cell.innerHTML = `<span class="badge badge-ok">Wash Complete · Clean</span>`;
    } else if (u.status === 'Washing' && u.wash_mode === 'truck_wash' && u.exterior_wash_completed) {
      cell.innerHTML = `<span class="badge badge-ok">Wash Complete</span>`;
    } else if (u.status === 'Washing') {
      cell.innerHTML = `<span class="badge badge-warn">Waiting to Wash</span>`;
    } else if (u.status === 'Maintenance' && u.active_maintenance) {
      const span = Math.max(1, Number(u.active_maintenance.end_at_min) - Number(u.active_maintenance.started_at_min));
      const pct = Math.min(100, Math.max(0, Math.round(((simTimeMin - Number(u.active_maintenance.started_at_min)) / span) * 100)));
      const lbl = u.active_maintenance.service_mode === 'tru_service' ? 'TRU Servicing' : 'Servicing';
      cell.innerHTML = `<span class="badge badge-info">${lbl} · ${pct}%</span>`;
    } else if (u.status === 'Maintenance' && (u.maintenance_completed || u.tru_service_completed)) {
      cell.innerHTML = `<span class="badge badge-ok">${u.tru_service_completed && !u.maintenance_completed ? 'TRU Complete' : 'PM Complete'}</span>`;
    } else if (u.status === 'Maintenance') {
      cell.innerHTML = `<span class="badge badge-warn">Waiting for Service</span>`;
    } else {
      const cls = u.status === 'Available' ? 'badge-ok' : u.status === 'Archived' ? 'badge-err' : 'badge-warn';
      cell.innerHTML = `<span class="badge ${cls}">${u.status}</span>`;
    }
  }
}
