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
              <span class="badge badge-info">${m.category.toUpperCase()}${m.trailer_type ? ' · ' + m.trailer_type : ''}</span>
              <span class="badge badge-warn">${m.confidence}</span>
            </div>
            <div class="row-actions">
              <input type="text" class="unit-num-input" data-model="${m.model_code}" placeholder="Unit # (optional)" style="width:140px;" />
              <button class="btn btn-primary btn-sm acquire-btn" data-model="${m.model_code}">Acquire to HQ (${ctx.repo.state.settings.hq_terminal_code})</button>
            </div>
          </div>
          ${m.model_note ? `<p class="muted" style="margin-top:8px;">Note: ${m.model_note}</p>` : ''}
          <p class="muted" style="margin-top:6px;">Units: ${m.unit_system} · Collected: ${m.collected_at} · <a href="${m.source_url}" target="_blank" style="color:var(--accent);">Primary Source</a></p>
          <div class="table-wrap"><table><thead><tr><th>Specification</th><th>Value</th><th>Provenance</th></tr></thead><tbody>${specRows}</tbody></table></div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="card">
      <h2>Dealer Catalog</h2>
      <p class="muted">V1.0 supports Tractor &amp; Dry Van acquisition with no financial deduction. Newly acquired units are placed at Headquarters with a clearly marked <strong>SIMULATED VIN</strong>.</p>
    </div>
    <div class="grid-auto">${cards}</div>
  `;

  container.querySelectorAll('.acquire-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.model;
      const model = ctx.catalog.find((m) => m.model_code === code);
      const input = container.querySelector(`.unit-num-input[data-model="${code}"]`);
      try {
        const unit = ctx.repo.acquireEquipment(model, input?.value || '');
        ctx.showBanner(`Acquired ${unit.unit_number} (${unit.simulated_vin}) at ${unit.current_terminal}.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}
