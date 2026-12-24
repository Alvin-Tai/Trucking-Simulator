let dealerMode = 'vehicles'; // 'vehicles' | 'parts'

export function renderDealerView(container, ctx) {
  const isVehicles = dealerMode === 'vehicles';

  const vehicleCards = (ctx.catalog || [])
    .map((m) => {
      const specRows = Object.entries(m.specs)
        .map(([k, v]) => {
          const conf = m.field_confidence?.[k] || m.confidence;
          const badgeCls = String(conf).startsWith('Verified') ? 'badge-ok' : 'badge-warn';
          return `<tr><td>${k}</td><td><strong>${v}</strong></td><td><span class="badge ${badgeCls}">${conf}</span></td></tr>`;
        })
        .join('');

      return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:start;gap:10px;flex-wrap:wrap;">
            <div>
              <h3 style="margin-bottom:4px;">${m.year} ${m.manufacturer} ${m.model_name}</h3>
              <span class="badge badge-info">${m.category.toUpperCase()}${m.cab_type ? ' · ' + m.cab_type : m.trailer_type ? ' · ' + m.trailer_type + (m.trailer_subtype ? ' · ' + m.trailer_subtype : '') : ''}</span>
              <span class="badge badge-warn">${m.confidence}</span>
            </div>
            <div class="row-actions">
              <button class="btn btn-primary btn-sm acquire-btn" data-model="${m.model_code}">Acquire to HQ (${ctx.repo.state.settings.hq_terminal_code})</button>
            </div>
          </div>
          <details style="margin-top:10px;">
            <summary style="cursor:pointer;color:var(--accent);font-size:0.9rem;font-weight:500;user-select:none;">View Specifications</summary>
            <p class="muted" style="margin-top:8px;">Units: ${m.unit_system} · Collected: ${m.collected_at} · <a href="${m.source_url}" target="_blank" style="color:var(--accent);">Primary Source</a></p>
            <div class="table-wrap"><table><thead><tr><th>Specification</th><th>Value</th><th>Provenance</th></tr></thead><tbody>${specRows}</tbody></table></div>
          </details>
        </div>
      `;
    })
    .join('');

  const invByCode = new Map((ctx.repo.state.parts_inventory || []).map((p) => [p.part_code, p.quantity || 0]));
  const partCards = (ctx.partsCatalog || [])
    .map((p) => {
      const owned = invByCode.get(p.part_code) || 0;
      const specRows = Object.entries(p.specs || {})
        .filter(([k]) => k !== 'fuel_bonus_pct')
        .map(([k, v]) => {
          const conf = p.field_confidence?.[k] || p.confidence;
          const badgeCls = String(conf).startsWith('Verified') ? 'badge-ok' : 'badge-warn';
          return `<tr><td>${k}</td><td><strong>${v}</strong></td><td><span class="badge ${badgeCls}">${conf}</span></td></tr>`;
        })
        .join('');

      return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:start;gap:10px;flex-wrap:wrap;">
            <div>
              <h3 style="margin-bottom:4px;">${p.manufacturer} ${p.model_name}</h3>
              <span class="badge badge-info">PART · ${p.part_type}</span>
              <span class="badge badge-warn">${p.confidence}</span>
              ${owned > 0 ? `<span class="badge badge-ok" style="margin-left:4px;">In Stock: ${owned}</span>` : ''}
              <div class="muted" style="font-size:12px;margin-top:4px;">${p.compatibility_note || ''}</div>
            </div>
            <div class="row-actions">
              <button class="btn btn-primary btn-sm buy-part-btn" data-part="${p.part_code}">Buy (+1 to Inventory)</button>
            </div>
          </div>
          <details style="margin-top:10px;">
            <summary style="cursor:pointer;color:var(--accent);font-size:0.9rem;font-weight:500;user-select:none;">View Specifications</summary>
            <p class="muted" style="margin-top:8px;">Units: ${p.unit_system} · Collected: ${p.collected_at} · <a href="${p.source_url}" target="_blank" style="color:var(--accent);">Primary Source</a></p>
            <div class="table-wrap"><table><thead><tr><th>Specification</th><th>Value</th><th>Provenance</th></tr></thead><tbody>${specRows}</tbody></table></div>
          </details>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <h2 style="margin:0;">Dealer Catalog</h2>
          <p class="muted" style="margin:4px 0 0;">
            ${isVehicles
              ? 'Acquire Tractors &amp; Trailers to Headquarters (no financial deduction yet). Rename Unit Numbers anytime in <strong>Fleet</strong>.'
              : 'Purchase trailer aerodynamic accessories into your global <strong>Fleet → Parts Inventory</strong>, then install them in <strong>Maintenance</strong> (time &amp; cost fields reserved).'}
          </p>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="dealerVehiclesBtn" class="btn ${isVehicles ? 'btn-primary' : 'btn-secondary'}">Vehicles</button>
          <button id="dealerPartsBtn" class="btn ${!isVehicles ? 'btn-primary' : 'btn-secondary'}">Parts &amp; Accessories</button>
        </div>
      </div>
    </div>
    <div class="grid-auto">${isVehicles ? vehicleCards : (partCards || '<div class="card"><p class="muted">No parts in catalog.</p></div>')}</div>
  `;

  container.querySelector('#dealerVehiclesBtn')?.addEventListener('click', () => {
    dealerMode = 'vehicles';
    renderDealerView(container, ctx);
  });
  container.querySelector('#dealerPartsBtn')?.addEventListener('click', () => {
    dealerMode = 'parts';
    renderDealerView(container, ctx);
  });

  container.querySelectorAll('.acquire-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.model;
      const model = ctx.catalog.find((m) => m.model_code === code);
      try {
        const unit = ctx.repo.acquireEquipment(model);
        ctx.showBanner(`Acquired ${unit.unit_number} (${unit.simulated_vin}) at ${unit.current_terminal}. You can edit its Unit # in Fleet.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.buy-part-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.part;
      const part = (ctx.partsCatalog || []).find((p) => p.part_code === code);
      try {
        const row = ctx.repo.buyPart(part, 1);
        ctx.showBanner(`Purchased 1x ${row.manufacturer} ${row.model_name} (In Stock: ${row.quantity}). View in Fleet → Parts Inventory and install in Maintenance.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}
