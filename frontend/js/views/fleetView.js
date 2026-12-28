import { getLiveUnitActivity } from '../services/clockService.js';
import { getPmStatus, getTruPmStatus } from './maintenanceView.js';

let fleetMode = 'vehicles'; // 'vehicles' | 'parts'

export function renderFleetView(container, ctx) {
  const isVehicles = fleetMode === 'vehicles';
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

  const bodyHtml = isVehicles
    ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit # &amp; Model</th><th>Category</th><th>VIN (Simulated)</th><th>Capacity / MPG</th><th>Odometer / TRU</th><th>Status</th><th>Terminal</th><th>Actions</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="8" class="muted">No equipment acquired yet. Visit Dealer to add units.</td></tr>'}</tbody>
        </table>
      </div>`
    : `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Part &amp; Code</th><th>Type</th><th>Compatible Trailers</th><th>Weight</th><th>Fuel Savings</th><th>Qty</th><th>Unit Price (Ref)</th></tr></thead>
          <tbody>${partRows || '<tr><td colspan="7" class="muted">No parts in inventory yet. Visit <strong>Dealer → Parts &amp; Accessories</strong> to purchase.</td></tr>'}</tbody>
        </table>
      </div>`;

  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
        <h2 style="margin:0;white-space:nowrap;">Fleet Management</h2>
        <div style="display:flex;gap:8px;flex-shrink:0;white-space:nowrap;">
          <button id="fleetVehiclesBtn" class="btn ${isVehicles ? 'btn-primary' : 'btn-secondary'}">Vehicles</button>
          <button id="fleetPartsBtn" class="btn ${!isVehicles ? 'btn-primary' : 'btn-secondary'}">Parts Inventory</button>
        </div>
      </div>
      <p class="muted" style="margin:8px 0 10px;">
        ${isVehicles
          ? 'Tractors and Trailers have independent locations and statuses. Edit any Unit # inline and click <strong>Save #</strong> anytime. Equipment locations are locked to real dispatches; use <strong>Operations → Equipment Repositioning</strong> to move empty units.'
          : 'Global company parts inventory. Move an eligible Dry Van / Reefer into <strong>Maintenance</strong> to install or remove Side Skirts.'}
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
  if (!container || fleetMode !== 'vehicles') return;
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
