let dealerMode = 'vehicles'; // 'vehicles' | 'parts'
const selectedTruByModel = {}; // model_code -> unit_code

export function renderDealerView(container, ctx) {
  const isVehicles = dealerMode === 'vehicles';
  const truList = ctx.reeferUnits || [];

  const getSelectedTru = (modelCode) => {
    if (!truList.length) return null;
    const saved = selectedTruByModel[modelCode];
    return truList.find((t) => t.unit_code === saved) || truList[0];
  };

  const renderTruConfigurator = (m, tru) => {
    if (!tru) return '';
    const sp = tru.specs || {};
    const baseWeight = Number(m.specs?.empty_weight_lbs || 0);
    const baseMsrp = Number(m.specs?.msrp_usd || 0);
    const gvwr = Number(m.specs?.gvwr_lbs || 0);
    const addedWeight = Number(sp.total_added_weight_lbs || 0);
    const unitMsrp = Number(sp.msrp_usd || 0);
    const totalWeight = baseWeight + addedWeight;
    const maxPayload = gvwr > 0 ? Math.max(0, gvwr - totalWeight) : 0;
    const totalMsrp = baseMsrp + unitMsrp;

    const options = truList
      .map(
        (t) =>
          `<option value="${t.unit_code}" ${t.unit_code === tru.unit_code ? 'selected' : ''}>${t.manufacturer} ${t.model_name} (+$${Number(t.specs?.msrp_usd || 0).toLocaleString()})</option>`
      )
      .join('');

    return `
      <div style="margin-top:10px;padding:10px;border:1px solid var(--border);border-radius:8px;background:rgba(255,255,255,0.02);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <label style="font-size:12px;font-weight:600;color:var(--text);">Reefer Unit (TRU)</label>
          <select class="tru-select" data-model="${m.model_code}" style="padding:4px 8px;border-radius:6px;font-size:12px;max-width:100%;">
            ${options}
          </select>
        </div>
        <details style="margin-top:6px;">
          <summary style="cursor:pointer;color:var(--accent);font-size:12px;font-weight:500;user-select:none;">Combined Summary (${tru.short_label || tru.model_name})</summary>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;margin-top:6px;padding-top:6px;border-top:1px solid var(--border);font-size:12px;">
            <div><span class="muted">Total Weight</span><div><strong>${totalWeight.toLocaleString()} lbs</strong></div></div>
            <div><span class="muted">Max Payload (GVWR)</span><div><strong>${maxPayload.toLocaleString()} lbs</strong></div></div>
            <div><span class="muted">Reefer Fuel Burn</span><div><strong>${sp.avg_fuel_burn_gph ?? 0.8} gal/hr</strong></div></div>
            <div><span class="muted">Total MSRP</span><div><strong>$${totalMsrp.toLocaleString()}</strong></div></div>
          </div>
        </details>
      </div>
    `;
  };

  const renderTruSpecDetails = (tru) => {
    if (!tru) return '';
    const specRows = Object.entries(tru.specs || {})
      .map(([k, v]) => {
        const conf = tru.field_confidence?.[k] || tru.confidence;
        const badgeCls = String(conf).startsWith('Verified') ? 'badge-ok' : 'badge-warn';
        return `<tr><td>${k}</td><td><strong>${v}</strong></td><td><span class="badge ${badgeCls}">${conf}</span></td></tr>`;
      })
      .join('');
    return `
      <details style="flex:1 1 240px;">
        <summary style="cursor:pointer;color:var(--accent);font-size:0.9rem;font-weight:500;user-select:none;">View Reefer Unit Specifications (${tru.short_label || tru.model_name})</summary>
        <p class="muted" style="margin-top:8px;">Units: ${tru.unit_system} · Collected: ${tru.collected_at} · <a href="${tru.source_url}" target="_blank" style="color:var(--accent);">Primary Source</a></p>
        <div class="table-wrap"><table><thead><tr><th>Specification</th><th>Value</th><th>Provenance</th></tr></thead><tbody>${specRows}</tbody></table></div>
      </details>
    `;
  };

  const vehicleCards = (ctx.catalog || [])
    .map((m) => {
      const isReefer = m.trailer_type === 'Reefer' && truList.length > 0;
      const selectedTru = isReefer ? getSelectedTru(m.model_code) : null;
      const specRows = Object.entries(m.specs)
        .map(([k, v]) => {
          const conf = m.field_confidence?.[k] || m.confidence;
          const badgeCls = String(conf).startsWith('Verified') ? 'badge-ok' : 'badge-warn';
          return `<tr><td>${k}</td><td><strong>${v}</strong></td><td><span class="badge ${badgeCls}">${conf}</span></td></tr>`;
        })
        .join('');

      const bodyDetails = `
        <details style="${isReefer ? 'flex:1 1 240px;' : 'margin-top:10px;'}">
          <summary style="cursor:pointer;color:var(--accent);font-size:0.9rem;font-weight:500;user-select:none;">View ${isReefer ? 'Body ' : ''}Specifications</summary>
          <p class="muted" style="margin-top:8px;">Units: ${m.unit_system} · Collected: ${m.collected_at} · <a href="${m.source_url}" target="_blank" style="color:var(--accent);">Primary Source</a></p>
          <div class="table-wrap"><table><thead><tr><th>Specification</th><th>Value</th><th>Provenance</th></tr></thead><tbody>${specRows}</tbody></table></div>
        </details>
      `;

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
          ${isReefer ? renderTruConfigurator(m, selectedTru) : ''}
          ${isReefer
            ? `<div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;margin-top:10px;">${bodyDetails}${renderTruSpecDetails(selectedTru)}</div>`
            : bodyDetails}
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
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
        <h2 style="margin:0;white-space:nowrap;">Dealer Catalog</h2>
        <div style="display:flex;gap:8px;flex-shrink:0;white-space:nowrap;">
          <button id="dealerVehiclesBtn" class="btn ${isVehicles ? 'btn-primary' : 'btn-secondary'}">Vehicles</button>
          <button id="dealerPartsBtn" class="btn ${!isVehicles ? 'btn-primary' : 'btn-secondary'}">Parts &amp; Accessories</button>
        </div>
      </div>
      <p class="muted" style="margin:8px 0 0;">
        ${isVehicles
          ? 'Acquire Tractors &amp; Trailers to Headquarters (no financial deduction yet). For Reefer trailers, pick a <strong>Thermo King</strong> or <strong>Carrier</strong> unit before delivery.'
          : 'Purchase trailer aerodynamic accessories into your global <strong>Fleet → Parts Inventory</strong>, then install them in <strong>Maintenance</strong> (time &amp; cost fields reserved).'}
      </p>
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

  container.querySelectorAll('.tru-select').forEach((sel) => {
    sel.addEventListener('change', () => {
      selectedTruByModel[sel.dataset.model] = sel.value;
      renderDealerView(container, ctx);
    });
  });

  container.querySelectorAll('.acquire-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.model;
      const model = ctx.catalog.find((m) => m.model_code === code);
      try {
        const reeferUnit = model?.trailer_type === 'Reefer' ? getSelectedTru(code) : null;
        const unit = ctx.repo.acquireEquipment(model, '', reeferUnit ? { reeferUnit } : {});
        const truMsg = unit.reefer_unit_label ? ` w/ ${unit.reefer_unit_label}` : '';
        ctx.showBanner(`Acquired ${unit.unit_number}${truMsg} (${unit.simulated_vin}) at ${unit.current_terminal}. You can edit its Unit # in Fleet.`, 'success');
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
