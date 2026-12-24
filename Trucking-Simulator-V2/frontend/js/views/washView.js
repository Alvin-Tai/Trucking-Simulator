let washMode = 'tank_washout'; // 'tank_washout' | 'truck_wash'

function formatUnitTypeBadge(u) {
  if (u.category === 'tractor') return `<span class="badge">TRACTOR</span>`;
  const parts = ['TRAILER', u.trailer_type || 'Dry Van'];
  if (u.trailer_subtype) parts.push(u.trailer_subtype);
  return `<span class="badge">${parts.join(' · ')}</span>`;
}

function formatCleanBadge(u) {
  if (u.trailer_type !== 'Tanker') return '';
  const st = u.tank_clean_status === 'Dirty' ? 'Dirty' : 'Clean';
  return st === 'Clean'
    ? `<span class="badge badge-ok" style="margin-left:6px;font-size:0.7rem;">Clean</span>`
    : `<span class="badge badge-err" style="margin-left:6px;font-size:0.7rem;">Dirty</span>`;
}

export function renderWashView(container, ctx) {
  const terminals = ctx.terminals || [];
  const certCodes = terminals.filter((t) => t.has_tank_washout).map((t) => t.code);
  const certSet = new Set(certCodes);
  const units = ctx.repo.state.equipment_units || [];
  const washRecords = ctx.repo.state.wash_records || [];

  const isTankMode = washMode === 'tank_washout';
  const activeWashing = units.filter((u) => u.status === 'Washing' && u.wash_mode === washMode);
  const otherWashingCount = units.filter((u) => u.status === 'Washing' && u.wash_mode !== washMode).length;

  const eligibleToAdd = units.filter((u) => {
    if (u.status !== 'Available') return false;
    if (isTankMode) {
      return u.category === 'trailer' && u.trailer_type === 'Tanker' && certSet.has(u.current_terminal);
    }
    return true;
  });

  const strandedDirtyTankers = isTankMode
    ? units.filter((u) => u.status === 'Available' && u.trailer_type === 'Tanker' && u.tank_clean_status === 'Dirty' && !certSet.has(u.current_terminal))
    : [];

  const bayRows = activeWashing
    .map((u) => {
      const lastWash = isTankMode ? u.last_washed_at : u.last_exterior_wash_at;
      const lastLabel = lastWash ? new Date(lastWash).toLocaleString() : 'Never';
      return `
      <tr>
        <td><strong>${u.unit_number}</strong>${formatCleanBadge(u)}</td>
        <td>${formatUnitTypeBadge(u)} · ${u.model_name}</td>
        <td><strong>${u.current_terminal}</strong></td>
        <td class="muted">${lastLabel}</td>
        <td>
          <button class="btn btn-primary btn-sm run-wash-btn" data-id="${u.id}">${isTankMode ? 'Run CIP Washout' : 'Run Exterior Wash'}</button>
          <button class="btn btn-secondary btn-sm remove-wash-btn" data-id="${u.id}">Remove</button>
        </td>
      </tr>`;
    })
    .join('');

  const addOptions = eligibleToAdd
    .map((u) => {
      const cleanTxt = u.trailer_type === 'Tanker' ? ` [${u.tank_clean_status === 'Dirty' ? 'Dirty' : 'Clean'}]` : '';
      return `<option value="${u.id}">${u.unit_number} (${u.category === 'tractor' ? 'Tractor' : u.trailer_type}${cleanTxt} · ${u.current_terminal})</option>`;
    })
    .join('');

  const strandedBanner = strandedDirtyTankers.length > 0
    ? `<div class="banner warn" style="margin:10px 0;">
        <strong>Dirty Tanker(s) Outside Certified Washout Terminals:</strong>
        ${strandedDirtyTankers.map((u) => `<strong>${u.unit_number}</strong> (${u.current_terminal})`).join(', ')}.
        Move via <strong>Operations → Equipment Repositioning</strong> to a certified terminal (${certCodes.join(', ')}) to wash.
      </div>`
    : '';

  const historyRows = washRecords
    .slice(0, 20)
    .map((r) => `
      <tr>
        <td class="muted">${new Date(r.completed_at).toLocaleString()}</td>
        <td><strong>${r.unit_number}</strong></td>
        <td>${r.terminal}</td>
        <td>${r.wash_type}</td>
        <td class="muted">${r.duration_min}m · $${Number(r.cost_usd || 0).toFixed(2)}</td>
        <td><span class="badge badge-ok">${r.status}</span></td>
      </tr>`)
    .join('');

  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;">Wash Facility</h2>
          <p class="muted" style="margin:4px 0 0;">
            ${isTankMode
              ? `Certified Food-Grade Interior Tank Washout terminals: <strong>${certCodes.join(', ')}</strong>. Duration &amp; cost reserved for future updates.`
              : `Exterior Truck Wash available at all <strong>${terminals.length}</strong> terminals for Tractors &amp; Trailers. Duration &amp; cost reserved for future updates.`}
            ${otherWashingCount > 0 ? ` · <strong>${otherWashingCount}</strong> unit(s) in the other bay.` : ''}
          </p>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="washModeTankBtn" class="btn ${isTankMode ? 'btn-primary' : 'btn-secondary'}">Tank Washout (Interior)</button>
          <button id="washModeTruckBtn" class="btn ${!isTankMode ? 'btn-primary' : 'btn-secondary'}">Truck Wash (Exterior)</button>
        </div>
      </div>

      ${strandedBanner}

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0 14px;">
        <select id="washUnitSelect" style="min-width:280px;">
          ${addOptions || `<option value="">${isTankMode ? 'No Tanker at certified terminal available' : 'No available unit to wash'}</option>`}
        </select>
        <button id="addToWashBtn" class="btn btn-primary" ${eligibleToAdd.length === 0 ? 'disabled' : ''}>
          ${isTankMode ? 'Add Tanker to Washout Bay' : 'Add Unit to Wash Bay'}
        </button>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit</th><th>Type / Model</th><th>Terminal</th><th>Last Washed</th><th>Actions</th></tr></thead>
          <tbody>${bayRows || `<tr><td colspan="5" class="muted">No units currently in ${isTankMode ? 'Tank Washout' : 'Truck Wash'}.</td></tr>`}</tbody>
        </table>
      </div>
    </div>

    <div class="card" style="margin-top:16px;">
      <h3>Recent Wash Log</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Completed</th><th>Unit</th><th>Terminal</th><th>Wash Type</th><th>Duration / Cost</th><th>Status</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="6" class="muted">No wash records yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector('#washModeTankBtn')?.addEventListener('click', () => {
    washMode = 'tank_washout';
    renderWashView(container, ctx);
  });
  container.querySelector('#washModeTruckBtn')?.addEventListener('click', () => {
    washMode = 'truck_wash';
    renderWashView(container, ctx);
  });
  container.querySelector('#addToWashBtn')?.addEventListener('click', () => {
    const sel = container.querySelector('#washUnitSelect');
    if (!sel?.value) return;
    try {
      const u = ctx.repo.addUnitToWash(Number(sel.value), washMode, terminals);
      ctx.clearOpsPreviews?.();
      ctx.showBanner(`Moved ${u.unit_number} into ${washMode === 'tank_washout' ? 'Tank Washout' : 'Truck Wash'} (locked from dispatch & archiving).`, 'info');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
  });
  container.querySelectorAll('.run-wash-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      try {
        const rec = ctx.repo.runUnitWash(Number(btn.dataset.id));
        ctx.showBanner(`Completed ${rec.wash_type} for ${rec.unit_number} at ${rec.terminal}.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
  container.querySelectorAll('.remove-wash-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      try {
        const u = ctx.repo.removeUnitFromWash(Number(btn.dataset.id));
        ctx.showBanner(`Removed ${u.unit_number} from Wash. Status restored to Available.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}
