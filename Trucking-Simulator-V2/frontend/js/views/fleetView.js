export function renderFleetView(container, ctx) {
  const units = ctx.repo.state.equipment_units;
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
          : u.trailer_type === 'Tanker' ? `${u.max_payload_lbs?.toLocaleString()} lbs · ${(u.max_volume_gal || 0).toLocaleString()} gal` : `${u.max_payload_lbs?.toLocaleString()} lbs · ${u.max_volume_cuft?.toLocaleString()} cu ft · ${u.max_pallets} plt`;
      const statusBadge = u.status === 'Available' ? 'badge-ok' : u.status === 'Archived' ? 'badge-err' : 'badge-warn';

      return `
        <tr>
          <td>
            <div class="row-actions" style="align-items:center;">
              <input type="text" class="unit-rename-input" data-id="${u.id}" value="${escapeAttr(u.unit_number)}" style="width:120px;padding:4px 8px;" />
              <button class="btn btn-secondary btn-sm rename-btn" data-id="${u.id}">Save #</button>
            </div>
            <div class="muted" style="margin-top:4px;">${u.year} ${u.manufacturer} ${u.model_name}</div>
          </td>
          <td><span class="badge badge-info">${u.category.toUpperCase()}${u.cab_type ? ' · ' + u.cab_type : u.trailer_type ? ' · ' + u.trailer_type + (u.trailer_subtype ? ' · ' + u.trailer_subtype : '') : ''}</span></td>
          <td><code>${u.simulated_vin}</code></td>
          <td>${cap}</td>
          <td><span class="badge ${statusBadge}">${u.status}</span>${u.trailer_type === 'Tanker' ? (u.tank_clean_status === 'Dirty' ? ' <span class="badge badge-err">Dirty</span>' : ' <span class="badge badge-ok">Clean</span>') : ''}</td>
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
                : `<button class="btn btn-danger btn-sm archive-btn" data-id="${u.id}">Archive</button>`}
          </td>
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

  container.innerHTML = `
    <div class="card">
      <h2>Fleet Management</h2>
      <p class="muted">Tractors and Trailers have independent locations and statuses. Edit any Unit # inline and click <strong>Save #</strong> anytime. Equipment locations are locked to real dispatches; use <strong>Operations → Equipment Repositioning</strong> to move empty tractors or trailers. Deleting archives the unit to protect historical dispatch records.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit # &amp; Model</th><th>Category</th><th>VIN (Simulated)</th><th>Capacity / MPG</th><th>Status</th><th>Terminal</th><th>Actions</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="muted">No equipment acquired yet. Visit Dealer to add units.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Equipment Location History</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Timestamp</th><th>Unit</th><th>Move</th><th>Reason</th><th>Notes</th></tr></thead>
          <tbody>${histRows || '<tr><td colspan="5" class="muted">No history entries yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;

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
