export function renderSettingsView(container, ctx) {
  const s = ctx.repo.state.settings;
  const terminalOptions = ctx.terminals
    .map((t) => `<option value="${t.code}" ${s.hq_terminal_code === t.code ? 'selected' : ''}>${t.code} — ${t.name}</option>`)
    .join('');

  container.innerHTML = `
    <div class="card">
      <h2>Company &amp; Economic Settings</h2>
      <p class="muted" style="margin-bottom:14px;">USDOT and KYU are company profile fields only. Changing default fuel/CPM/rate/speed never alters historical dispatch snapshots.</p>
      <form id="settingsForm">
        <div class="settings-group">
          <h3>Company &amp; HQ</h3>
          <div class="settings-grid">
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
            <label class="field" style="grid-column: 1 / -1;">Headquarters Terminal
              <select name="hq_terminal_code">${terminalOptions}</select>
            </label>
          </div>
        </div>

        <div class="settings-group">
          <h3>Fuel, Rates &amp; Speed</h3>
          <div class="settings-grid">
            <label class="field">Diesel Price ($ / US gal)
              <input name="diesel_price_usd_per_gal" type="number" step="0.01" min="0" value="${s.diesel_price_usd_per_gal}" required />
            </label>
            <label class="field">Dry Van Rate ($ / lb / mi)
              <input name="default_rate_per_lb_mile" type="number" step="0.00001" min="0" value="${s.default_rate_per_lb_mile}" required />
            </label>
            <label class="field">Food-Grade Tanker Rate ($ / lb / mi)
              <input name="tanker_rate_per_lb_mile" type="number" step="0.00001" min="0" value="${s.tanker_rate_per_lb_mile ?? 0.000155}" required />
              <span class="muted" style="font-size:11px;">~40% higher than Dry Van (DAT 2026 tanker benchmark).</span>
            </label>
            <label class="field">Reefer Rate ($ / lb / mi)
              <input name="reefer_rate_per_lb_mile" type="number" step="0.00001" min="0" value="${s.reefer_rate_per_lb_mile ?? 0.000145}" required />
              <span class="muted" style="font-size:11px;">~30% higher than Dry Van (cold-chain benchmark).</span>
            </label>
            <label class="field">Grain Hopper Rate ($ / lb / mi)
              <input name="grain_rate_per_lb_mile" type="number" step="0.00001" min="0" value="${s.grain_rate_per_lb_mile ?? 0.000125}" required />
              <span class="muted" style="font-size:11px;">~10% higher than Dry Van (ag hopper benchmark: 0–15% premium).</span>
            </label>
            <label class="field">Reefer Fuel Price ($ / US gal dyed diesel)
              <input name="reefer_diesel_price_usd_per_gal" type="number" step="0.01" min="0" value="${s.reefer_diesel_price_usd_per_gal ?? 5.9}" required />
              <span class="muted" style="font-size:11px;">Off-highway tax-exempt dyed diesel for TRU unit.</span>
            </label>
            <label class="field">Reefer Ambient Burn (gal / hr)
              <input name="reefer_ambient_fuel_burn_gph" type="number" step="0.05" min="0" value="${s.reefer_ambient_fuel_burn_gph ?? 0.2}" required />
              <span class="muted" style="font-size:11px;">Intermittent Start-Stop burn for Ambient mode (Chilled/Frozen use TRU rating).</span>
            </label>
            <label class="field" style="grid-column: 1 / -1;">Fallback Avg Speed (mph)
              <input name="avg_speed_mph" type="number" step="1" min="1" max="80" value="${s.avg_speed_mph || 45}" required />
              <span class="muted" style="font-size:11px;">Fallback only when the offline highway graph is unavailable. Live dispatches use per-segment highway speeds &amp; real-time traffic (CA truck limit: 55 mph, CVC 22406).</span>
            </label>
          </div>
        </div>

        <div class="settings-group">
          <h3>Day Cab Policy</h3>
          <div class="settings-grid">
            <label class="field">Day Cab Hard Max Range (miles)
              <input name="day_cab_hard_max_miles" type="number" step="1" min="1" max="1500" value="${s.day_cab_hard_max_miles || 450}" required />
              <span class="muted" style="font-size:11px;">Above this distance strictly requires a Sleeper tractor.</span>
            </label>
            <label class="field">Day Cab Overnight Hotel Fee ($)
              <input name="day_cab_hotel_fee_usd" type="number" step="1" min="0" value="${s.day_cab_hotel_fee_usd ?? 150}" required />
              <span class="muted" style="font-size:11px;">Applied when staying overnight away from home (also caps short recovery fee).</span>
            </label>
            <label class="field">Return-Home Bobtail Threshold (miles)
              <input name="day_cab_return_home_threshold_miles" type="number" step="1" min="0" value="${s.day_cab_return_home_threshold_miles ?? 150}" required />
              <span class="muted" style="font-size:11px;">Freight Dispatch: if away return distance &le; limit (within hard max), auto-add paid Bobtail return.</span>
            </label>
            <label class="field">Manual Reposition Recovery Threshold (miles)
              <input name="day_cab_short_recovery_miles" type="number" step="1" min="0" value="${s.day_cab_short_recovery_miles ?? 100}" required />
              <span class="muted" style="font-size:11px;">Manual Reposition: distance &le; limit uses per-mile recovery; above charges hotel fee.</span>
            </label>
            <label class="field" style="grid-column: 1 / -1;">Short Driver Recovery Rate ($ / mi, capped at Hotel Fee)
              <input name="day_cab_short_recovery_rate_usd_per_mile" type="number" step="0.01" min="0" value="${s.day_cab_short_recovery_rate_usd_per_mile ?? 2.0}" required />
              <span class="muted" style="font-size:11px;">Cost to bring the driver back when leaving a Day Cab nearby (min of miles &times; rate and hotel fee).</span>
            </label>
          </div>
        </div>

        <div class="settings-group">
          <h3>Timing &amp; Late Penalty</h3>
          <div class="settings-grid">
            <label class="field">Late Penalty ($ / Late Order)
              <input name="late_penalty_usd_per_order" type="number" step="1" min="0" value="${s.late_penalty_usd_per_order ?? 300}" required />
              <span class="muted" style="font-size:11px;">Fixed chargeback deducted per late order (set 0 to disable).</span>
            </label>
            <label class="field">Missed Pickup Penalty ($ / Order)
              <input name="missed_pickup_penalty_usd_per_order" type="number" step="1" min="0" value="${s.missed_pickup_penalty_usd_per_order ?? 200}" required />
              <span class="muted" style="font-size:11px;">US broker TONU / missed pickup appt fee (typical $150–$300, set 0 to disable).</span>
            </label>
            <label class="field">Pre-Trip Check (min)
              <input name="pre_trip_minutes" type="number" step="1" min="0" value="${s.pre_trip_minutes ?? 15}" required />
              <span class="muted" style="font-size:11px;">FMCSA pre-trip inspection before every tractor dispatch (0 to disable).</span>
            </label>
            <label class="field">Post-Trip Check (min)
              <input name="post_trip_minutes" type="number" step="1" min="0" value="${s.post_trip_minutes ?? 15}" required />
              <span class="muted" style="font-size:11px;">FMCSA DVIR post-trip inspection after final leg (does not affect order late status, 0 to disable).</span>
            </label>
            <label class="field">Drop &amp; Hook Time (min)
              <input name="drop_hook_minutes" type="number" step="1" min="0" value="${s.drop_hook_minutes ?? 15}" required />
              <span class="muted" style="font-size:11px;">Gate &amp; couple time when picking up a pre-loaded trailer.</span>
            </label>
            <label class="field">Fixed Dock Time (min / stop)
              <input name="base_dock_minutes" type="number" step="1" min="0" value="${s.base_dock_minutes ?? 15}" required />
              <span class="muted" style="font-size:11px;">Gate check-in, backing, doors &amp; BOL charged once per stop.</span>
            </label>
            <label class="field">Pallet Service Rate (min / pallet)
              <input name="minutes_per_pallet" type="number" step="1" min="0" value="${s.minutes_per_pallet ?? 2}" required />
              <span class="muted" style="font-size:11px;">Forklift load/unload time per pallet (0 to disable).</span>
            </label>
            <label class="field">Liquid Pump Rate (gal / min)
              <input name="liquid_pump_rate_gpm" type="number" step="1" min="1" value="${s.liquid_pump_rate_gpm ?? 100}" required />
              <span class="muted" style="font-size:11px;">Food-grade tanker load/unload flow rate (100 GPM &approx; 60 min per 6,000 gal).</span>
            </label>
            <label class="field">Tank Washout Duration (min)
              <input name="tank_washout_minutes" type="number" step="5" min="0" value="${s.tank_washout_minutes ?? 120}" required />
              <span class="muted" style="font-size:11px;">Food-grade CIP interior wash turnaround (default 120 min / 2h, Estimated).</span>
            </label>
            <label class="field">Tank Washout Cost ($)
              <input name="tank_washout_cost_usd" type="number" step="1" min="0" value="${s.tank_washout_cost_usd ?? 250}" required />
              <span class="muted" style="font-size:11px;">Recorded per completed food-grade tank washout ($150–$400 US range, Estimated).</span>
            </label>
            <label class="field">Tractor Wash Duration (min)
              <input name="tractor_wash_minutes" type="number" step="5" min="0" value="${s.tractor_wash_minutes ?? 30}" required />
              <span class="muted" style="font-size:11px;">Exterior tractor wash turnaround (default 30 min, Estimated).</span>
            </label>
            <label class="field">Tractor Wash Cost ($)
              <input name="tractor_wash_cost_usd" type="number" step="1" min="0" value="${s.tractor_wash_cost_usd ?? 52}" required />
              <span class="muted" style="font-size:11px;">Exterior tractor wash fee (Blue Beacon ref. $52.50, Estimated).</span>
            </label>
            <label class="field">Trailer Wash Duration (min)
              <input name="trailer_wash_minutes" type="number" step="5" min="0" value="${s.trailer_wash_minutes ?? 25}" required />
              <span class="muted" style="font-size:11px;">Exterior trailer wash turnaround (default 25 min, Estimated).</span>
            </label>
            <label class="field">Trailer Wash Cost ($)
              <input name="trailer_wash_cost_usd" type="number" step="1" min="0" value="${s.trailer_wash_cost_usd ?? 35}" required />
              <span class="muted" style="font-size:11px;">Exterior trailer wash fee ($33–$55 US range, Estimated).</span>
            </label>
          </div>
        </div>

        <div class="settings-group">
          <h3>Preventive Maintenance (PM) &amp; TRU Service</h3>
          <div class="settings-grid">
            <label class="field">Tractor PM Due Soon (mi)
              <input name="tractor_pm_warn_miles" type="number" step="500" min="0" value="${s.tractor_pm_warn_miles ?? 25000}" required />
            </label>
            <label class="field">Tractor PM Overdue (mi)
              <input name="tractor_pm_overdue_miles" type="number" step="500" min="0" value="${s.tractor_pm_overdue_miles ?? 30000}" required />
            </label>
            <label class="field">Tractor PM Duration (min)
              <input name="tractor_pm_minutes" type="number" step="10" min="0" value="${s.tractor_pm_minutes ?? 180}" required />
              <span class="muted" style="font-size:11px;">Default 180 min (3h, Estimated).</span>
            </label>
            <label class="field">Tractor PM Cost ($)
              <input name="tractor_pm_cost_usd" type="number" step="10" min="0" value="${s.tractor_pm_cost_usd ?? 450}" required />
              <span class="muted" style="font-size:11px;">Estimated shop PM fee ($450 default).</span>
            </label>
            <label class="field">Trailer PM Due Soon (mi)
              <input name="trailer_pm_warn_miles" type="number" step="500" min="0" value="${s.trailer_pm_warn_miles ?? 30000}" required />
            </label>
            <label class="field">Trailer PM Overdue (mi)
              <input name="trailer_pm_overdue_miles" type="number" step="500" min="0" value="${s.trailer_pm_overdue_miles ?? 40000}" required />
            </label>
            <label class="field">Trailer PM Duration (min)
              <input name="trailer_pm_minutes" type="number" step="10" min="0" value="${s.trailer_pm_minutes ?? 120}" required />
              <span class="muted" style="font-size:11px;">Default 120 min (2h, Estimated).</span>
            </label>
            <label class="field">Trailer PM Cost ($)
              <input name="trailer_pm_cost_usd" type="number" step="10" min="0" value="${s.trailer_pm_cost_usd ?? 250}" required />
              <span class="muted" style="font-size:11px;">Estimated chassis/brake/tire PM fee ($250 default).</span>
            </label>
            <label class="field">Reefer TRU Due Soon (hrs)
              <input name="tru_pm_warn_hours" type="number" step="25" min="0" value="${s.tru_pm_warn_hours ?? 1500}" required />
            </label>
            <label class="field">Reefer TRU Overdue (hrs)
              <input name="tru_pm_overdue_hours" type="number" step="25" min="0" value="${s.tru_pm_overdue_hours ?? 2000}" required />
            </label>
            <label class="field">Reefer TRU Service Duration (min)
              <input name="tru_pm_minutes" type="number" step="10" min="0" value="${s.tru_pm_minutes ?? 120}" required />
              <span class="muted" style="font-size:11px;">Separate from chassis PM (default 120 min, Estimated).</span>
            </label>
            <label class="field">Reefer TRU Service Cost ($)
              <input name="tru_pm_cost_usd" type="number" step="10" min="0" value="${s.tru_pm_cost_usd ?? 350}" required />
              <span class="muted" style="font-size:11px;">Estimated refrigeration unit service ($350 default).</span>
            </label>
          </div>
        </div>

        <div style="margin-top: 8px;">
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
      ctx.showBanner('Fallback avg speed must be greater than 0 mph.', 'error');
      return;
    }
    ctx.repo.updateSettings({
      username: String(fd.get('username') || '').trim(),
      company_name: String(fd.get('company_name') || '').trim(),
      usdot: String(fd.get('usdot') || '').trim(),
      kyu: String(fd.get('kyu') || '').trim(),
      hq_terminal_code: String(fd.get('hq_terminal_code') || 'LA'),
      diesel_price_usd_per_gal: Number(fd.get('diesel_price_usd_per_gal')),
      default_rate_per_lb_mile: Number(fd.get('default_rate_per_lb_mile')),
      tanker_rate_per_lb_mile: Math.max(0, Number(fd.get('tanker_rate_per_lb_mile')) || 0),
      reefer_rate_per_lb_mile: Math.max(0, Number(fd.get('reefer_rate_per_lb_mile')) || 0),
      grain_rate_per_lb_mile: Math.max(0, Number(fd.get('grain_rate_per_lb_mile')) || 0),
      reefer_diesel_price_usd_per_gal: Math.max(0, Number(fd.get('reefer_diesel_price_usd_per_gal')) || 0),
      reefer_ambient_fuel_burn_gph: Math.max(0, Number(fd.get('reefer_ambient_fuel_burn_gph')) || 0),
      liquid_pump_rate_gpm: Math.max(1, Number(fd.get('liquid_pump_rate_gpm')) || 100),
      tank_washout_minutes: Math.max(0, Number(fd.get('tank_washout_minutes')) || 0),
      tank_washout_cost_usd: Math.max(0, Number(fd.get('tank_washout_cost_usd')) || 0),
      tractor_wash_minutes: Math.max(0, Number(fd.get('tractor_wash_minutes')) || 0),
      tractor_wash_cost_usd: Math.max(0, Number(fd.get('tractor_wash_cost_usd')) || 0),
      trailer_wash_minutes: Math.max(0, Number(fd.get('trailer_wash_minutes')) || 0),
      trailer_wash_cost_usd: Math.max(0, Number(fd.get('trailer_wash_cost_usd')) || 0),
      avg_speed_mph: avgSpeed,
      day_cab_hard_max_miles: Math.max(1, Number(fd.get('day_cab_hard_max_miles')) || 450),
      day_cab_return_home_threshold_miles: Math.max(0, Number(fd.get('day_cab_return_home_threshold_miles')) || 0),
      day_cab_short_recovery_miles: Math.max(0, Number(fd.get('day_cab_short_recovery_miles')) || 0),
      day_cab_short_recovery_rate_usd_per_mile: Math.max(0, Number(fd.get('day_cab_short_recovery_rate_usd_per_mile')) || 0),
      day_cab_hotel_fee_usd: Math.max(0, Number(fd.get('day_cab_hotel_fee_usd')) || 0),
      late_penalty_usd_per_order: Math.max(0, Number(fd.get('late_penalty_usd_per_order')) || 0),
      missed_pickup_penalty_usd_per_order: Math.max(0, Number(fd.get('missed_pickup_penalty_usd_per_order')) || 0),
      base_dock_minutes: Math.max(0, Number(fd.get('base_dock_minutes')) || 0),
      minutes_per_pallet: Math.max(0, Number(fd.get('minutes_per_pallet')) || 0),
      pre_trip_minutes: Math.max(0, Number(fd.get('pre_trip_minutes')) || 0),
      post_trip_minutes: Math.max(0, Number(fd.get('post_trip_minutes')) || 0),
      drop_hook_minutes: Math.max(0, Number(fd.get('drop_hook_minutes')) || 0),
      tractor_pm_warn_miles: Math.max(0, Number(fd.get('tractor_pm_warn_miles')) || 0),
      tractor_pm_overdue_miles: Math.max(0, Number(fd.get('tractor_pm_overdue_miles')) || 0),
      tractor_pm_minutes: Math.max(0, Number(fd.get('tractor_pm_minutes')) || 0),
      tractor_pm_cost_usd: Math.max(0, Number(fd.get('tractor_pm_cost_usd')) || 0),
      trailer_pm_warn_miles: Math.max(0, Number(fd.get('trailer_pm_warn_miles')) || 0),
      trailer_pm_overdue_miles: Math.max(0, Number(fd.get('trailer_pm_overdue_miles')) || 0),
      trailer_pm_minutes: Math.max(0, Number(fd.get('trailer_pm_minutes')) || 0),
      trailer_pm_cost_usd: Math.max(0, Number(fd.get('trailer_pm_cost_usd')) || 0),
      tru_pm_warn_hours: Math.max(0, Number(fd.get('tru_pm_warn_hours')) || 0),
      tru_pm_overdue_hours: Math.max(0, Number(fd.get('tru_pm_overdue_hours')) || 0),
      tru_pm_minutes: Math.max(0, Number(fd.get('tru_pm_minutes')) || 0),
      tru_pm_cost_usd: Math.max(0, Number(fd.get('tru_pm_cost_usd')) || 0)
    });
    ctx.showBanner('Settings saved. Historical dispatch snapshots remain unchanged.', 'success');
    ctx.renderAll();
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
