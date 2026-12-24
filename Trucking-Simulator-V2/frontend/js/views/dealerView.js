export function renderDealerView(container, ctx) {
  const cards = ctx.catalog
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

  container.innerHTML = `
    <div class="card">
      <h2>Dealer Catalog</h2>
      <p class="muted">V1.x supports Tractor &amp; Dry Van acquisition with no financial deduction. Units are placed at Headquarters with a default fleet number and <strong>SIMULATED VIN</strong>; rename Unit Numbers anytime in <strong>Fleet</strong>.</p>
    </div>
    <div class="grid-auto">${cards}</div>
  `;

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
}
