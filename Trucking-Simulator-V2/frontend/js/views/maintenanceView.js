export function renderMaintenanceView(container, ctx) {
  const units = ctx.repo.state.equipment_units || [];
  const availableUnits = units.filter((u) => u.status === 'Available');
  const inMaintUnits = units.filter((u) => u.status === 'Maintenance');
  const records = ctx.repo.state.maintenance_records || [];
  const skirtStock = (ctx.repo.state.parts_inventory || []).filter(
    (p) => p.part_type === 'Side Skirt' && (p.quantity || 0) > 0
  );

  const addOptions = availableUnits
    .map((u) => `<option value="${u.id}">${u.unit_number} (${u.category.toUpperCase()} · ${u.current_terminal}) — ${u.year} ${u.manufacturer} ${u.model_name}</option>`)
    .join('');

  const maintRows = inMaintUnits
    .map((u) => {
      const lastSvc = u.last_service_at
        ? new Date(u.last_service_at).toLocaleString()
        : 'Never';
      const isSkirtEligible = u.category === 'trailer' && ['Dry Van', 'Reefer'].includes(u.trailer_type);
      let aeroHtml = '';
      if (isSkirtEligible) {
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
      return `
      <tr>
        <td>
          <strong>${u.unit_number}</strong>${skirtBadge}
          <div class="muted" style="font-size:12px;">${u.year} ${u.manufacturer} ${u.model_name}${u.has_side_skirt && u.side_skirt_name ? ` · ${u.side_skirt_name}` : ''}</div>
        </td>
        <td><span class="badge badge-info">${u.category.toUpperCase()}${u.cab_type ? ' · ' + u.cab_type : u.trailer_type ? ' · ' + u.trailer_type + (u.trailer_subtype ? ' · ' + u.trailer_subtype : '') : ''}</span></td>
        <td><strong>${u.current_terminal}</strong></td>
        <td><span class="badge badge-warn">Maintenance</span></td>
        <td class="muted">${lastSvc}</td>
        <td>
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start;">
            <button class="btn btn-primary btn-sm run-maint-btn" data-id="${u.id}">Inspect / Service</button>
            ${aeroHtml}
            <button class="btn btn-secondary btn-sm remove-maint-btn" data-id="${u.id}">Remove</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  const histRows = records
    .slice(0, 15)
    .map((r) => `
      <tr>
        <td><strong>${r.unit_number}</strong></td>
        <td>${r.category.toUpperCase()}</td>
        <td>${r.terminal}</td>
        <td>${escapeHtml(r.service_type)}</td>
        <td><span class="badge badge-ok">${r.status}</span></td>
        <td class="muted">${r.duration_min}m / $${Number(r.cost_usd || 0).toFixed(2)}</td>
        <td class="muted">${new Date(r.completed_at).toLocaleString()}</td>
      </tr>`)
    .join('');

  container.innerHTML = `
    <div class="card">
      <h2>Maintenance &amp; Inspection Bay</h2>
      <p class="muted">Any tractor or trailer at any terminal added here is locked to <strong>Maintenance</strong> status in Fleet and excluded from all dispatches until removed. Eligible <strong>Dry Van / Reefer</strong> trailers can also install or remove Side Skirts from your <strong>Parts Inventory</strong> (duration &amp; cost reserved).</p>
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
          <thead><tr><th>Unit</th><th>Category</th><th>Terminal</th><th>Status</th><th>Last Serviced</th><th>Actions</th></tr></thead>
          <tbody>${maintRows || '<tr><td colspan="6" class="muted">No vehicles currently in Maintenance.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Service &amp; Inspection History (${records.length})</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit</th><th>Category</th><th>Terminal</th><th>Service Type</th><th>Status</th><th>Time / Cost (Reserved)</th><th>Completed</th></tr></thead>
          <tbody>${histRows || '<tr><td colspan="7" class="muted">No maintenance records yet.</td></tr>'}</tbody>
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
      try {
        const rec = ctx.repo.runUnitMaintenance(Number(btn.dataset.id), 'PM Inspection / Service');
        ctx.showBanner(`Inspection & service completed instantaneously for ${rec.unit_number} (Time: 0m, Cost: $0.00 — placeholder). Vehicle remains in Maintenance until removed.`, 'success');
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
        ctx.showBanner(`Installed ${unit.side_skirt_name} on ${unit.unit_number} (Time: 0m, Cost: $0.00 — placeholder). Fuel bonus: +${((unit.skirt_fuel_bonus_pct || 0) * 100).toFixed(1)}%, added weight: +${unit.skirt_weight_lbs} lbs.`, 'success');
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
