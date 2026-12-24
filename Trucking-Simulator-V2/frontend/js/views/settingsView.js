export function renderSettingsView(container, ctx) {
  const s = ctx.repo.state.settings;
  const terminalOptions = ctx.terminals
    .map((t) => `<option value="${t.code}" ${s.hq_terminal_code === t.code ? 'selected' : ''}>${t.code} — ${t.name}</option>`)
    .join('');

  container.innerHTML = `
    <div class="card">
      <h2>Company &amp; Economic Settings</h2>
      <p class="muted">USDOT and KYU are company profile fields only. Changing default fuel/CPM/rate/speed never alters historical dispatch snapshots.</p>
      <form id="settingsForm" class="form-grid">
        <label class="field">Username
          <input name="username" value="${escapeHtml(s.username)}" required />
        </label>
        <label class="field">Company Name
          <input name="company_name" value="${escapeHtml(s.company_name)}" required />
        </label>
        <label class="field">USDOT Number
          <input name="usdot" value="${escapeHtml(s.usdot || '')}" />
        </label>
        <label class="field">KYU Number (Optional)
          <input name="kyu" value="${escapeHtml(s.kyu || '')}" />
        </label>
        <label class="field">Headquarters Terminal
          <select name="hq_terminal_code">${terminalOptions}</select>
        </label>
        <label class="field">Diesel Price ($ / US gal)
          <input name="diesel_price_usd_per_gal" type="number" step="0.01" min="0" value="${s.diesel_price_usd_per_gal}" required />
        </label>
        <label class="field">Driver Cost Per Mile ($ / mi)
          <input name="driver_cpm_usd" type="number" step="0.01" min="0" value="${s.driver_cpm_usd}" required />
        </label>
        <label class="field">Default Rate ($ / lb / mi)
          <input name="default_rate_per_lb_mile" type="number" step="0.00001" min="0" value="${s.default_rate_per_lb_mile}" required />
        </label>
        <label class="field">Average Effective Speed (mph)
          <input name="avg_speed_mph" type="number" step="1" min="1" max="80" value="${s.avg_speed_mph || 45}" required />
          <span class="muted" style="font-size:11px;">CA truck limit: 55 mph (CVC 22406). Default 45 mph accounts for grades, ramps, and traffic.</span>
        </label>
        <label class="field">Day Cab No-Hotel Range (miles)
          <input name="day_cab_max_miles" type="number" step="1" min="1" max="1000" value="${s.day_cab_max_miles || 300}" required />
          <span class="muted" style="font-size:11px;">Up to this distance runs normally with no overnight hotel fee.</span>
        </label>
        <label class="field">Day Cab Hard Max Range (miles)
          <input name="day_cab_hard_max_miles" type="number" step="1" min="1" max="1500" value="${s.day_cab_hard_max_miles || 450}" required />
          <span class="muted" style="font-size:11px;">Above this distance strictly requires a Sleeper tractor.</span>
        </label>
        <label class="field">Day Cab Overnight Hotel Fee ($)
          <input name="day_cab_hotel_fee_usd" type="number" step="1" min="0" value="${s.day_cab_hotel_fee_usd ?? 150}" required />
          <span class="muted" style="font-size:11px;">Applied when a Day Cab stays overnight away from its starting terminal.</span>
        </label>
        <label class="field">Day Cab Return-Home Threshold (miles)
          <input name="day_cab_return_home_threshold_miles" type="number" step="1" min="0" value="${s.day_cab_return_home_threshold_miles ?? 150}" required />
          <span class="muted" style="font-size:11px;">If away return distance &le; this limit (within hard max), auto-add a paid Bobtail return leg.</span>
        </label>
        <label class="field">Late Penalty ($ / Late Order)
          <input name="late_penalty_usd_per_order" type="number" step="1" min="0" value="${s.late_penalty_usd_per_order ?? 300}" required />
          <span class="muted" style="font-size:11px;">Fixed chargeback deducted per late order (set 0 to disable).</span>
        </label>
        <label class="field">Fixed Dock Time (min / stop)
          <input name="base_dock_minutes" type="number" step="1" min="0" value="${s.base_dock_minutes ?? 15}" required />
          <span class="muted" style="font-size:11px;">Gate check-in, backing, doors &amp; BOL charged once per stop.</span>
        </label>
        <label class="field">Pallet Service Rate (min / pallet)
          <input name="minutes_per_pallet" type="number" step="1" min="0" value="${s.minutes_per_pallet ?? 2}" required />
          <span class="muted" style="font-size:11px;">Forklift load/unload time per pallet (0 to disable).</span>
        </label>
        <label class="field">Drop &amp; Hook Time (min)
          <input name="drop_hook_minutes" type="number" step="1" min="0" value="${s.drop_hook_minutes ?? 15}" required />
          <span class="muted" style="font-size:11px;">Gate &amp; couple time when picking up a pre-loaded trailer.</span>
        </label>
        <div style="grid-column: 1 / -1; margin-top: 6px;">
          <button type="submit" class="btn btn-primary">Save Settings</button>
        </div>
      </form>
    </div>

    <div class="card">
      <h3>Schema &amp; Migration Status</h3>
      <p class="muted">Schema Version: <strong>v${ctx.repo.state.schema_version}</strong> · Applied Migrations: ${ctx.repo.state.migrations.map((m) => m.name).join(', ')}</p>
    </div>
  `;

  container.querySelector('#settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const avgSpeed = Number(fd.get('avg_speed_mph'));
    if (!(avgSpeed > 0)) {
      ctx.showBanner('Average effective speed must be greater than 0 mph.', 'error');
      return;
    }
    ctx.repo.updateSettings({
      username: String(fd.get('username') || '').trim(),
      company_name: String(fd.get('company_name') || '').trim(),
      usdot: String(fd.get('usdot') || '').trim(),
      kyu: String(fd.get('kyu') || '').trim(),
      hq_terminal_code: String(fd.get('hq_terminal_code') || 'LA'),
      diesel_price_usd_per_gal: Number(fd.get('diesel_price_usd_per_gal')),
      driver_cpm_usd: Number(fd.get('driver_cpm_usd')),
      default_rate_per_lb_mile: Number(fd.get('default_rate_per_lb_mile')),
      avg_speed_mph: avgSpeed,
      day_cab_max_miles: Number(fd.get('day_cab_max_miles')) || 300,
      day_cab_hard_max_miles: Math.max(Number(fd.get('day_cab_max_miles')) || 300, Number(fd.get('day_cab_hard_max_miles')) || 450),
      day_cab_return_home_threshold_miles: Math.max(0, Number(fd.get('day_cab_return_home_threshold_miles')) || 0),
      day_cab_hotel_fee_usd: Math.max(0, Number(fd.get('day_cab_hotel_fee_usd')) || 0),
      late_penalty_usd_per_order: Math.max(0, Number(fd.get('late_penalty_usd_per_order')) || 0),
      base_dock_minutes: Math.max(0, Number(fd.get('base_dock_minutes')) || 0),
      minutes_per_pallet: Math.max(0, Number(fd.get('minutes_per_pallet')) || 0),
      drop_hook_minutes: Math.max(0, Number(fd.get('drop_hook_minutes')) || 0)
    });
    ctx.showBanner('Settings saved. Historical dispatch snapshots remain unchanged.', 'success');
    ctx.renderAll();
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
