import { formatSimClock } from '../../services/clockService.js';
import { formatUsd } from './opsShared.js';
import { computeLoadMinPhysicalMin } from '../../services/loadBoardService.js';
import { getScheduledPlansForMatch, evaluateFillInLoad } from '../../services/scheduleService.js';

let lbFilterOrigin = '';
let lbFilterDest = '';
let lbFilterType = '';
let lbFilterTemp = '';
let lbFilterWindow = '';
let lbFilterMatchPlan = '';
let lbSortBy = 'pickup'; // 'pickup' | 'revenue' | 'distance'

export function getLoadBoardFilters() {
  return { lbFilterOrigin, lbFilterDest, lbFilterType, lbFilterTemp, lbFilterWindow, lbFilterMatchPlan, lbSortBy };
}

export function setLoadBoardFilter(key, val) {
  if (key === 'origin') lbFilterOrigin = val;
  else if (key === 'dest') lbFilterDest = val;
  else if (key === 'type') lbFilterType = val;
  else if (key === 'temp') lbFilterTemp = val;
  else if (key === 'window') lbFilterWindow = val;
  else if (key === 'matchPlan') lbFilterMatchPlan = val;
  else if (key === 'sort') lbSortBy = val;
}

function getFilteredLoadBoardLoads(ctx) {
  const raw = ctx.repo.state.load_board?.loads || [];
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const matchPlans = getScheduledPlansForMatch(ctx.repo.state);
  const activeMatch = lbFilterMatchPlan ? matchPlans.find((m) => m.plan_code === lbFilterMatchPlan) : null;
  if (lbFilterMatchPlan && !activeMatch) lbFilterMatchPlan = '';
  const matchMetaById = new Map();

  const filtered = raw.filter((l) => {
    if (lbFilterOrigin && l.origin_terminal !== lbFilterOrigin) return false;
    if (lbFilterDest && l.destination_terminal !== lbFilterDest) return false;
    if (lbFilterType && l.required_trailer_type !== lbFilterType) return false;
    if (lbFilterTemp && l.temp_mode !== lbFilterTemp) return false;
    if (lbFilterWindow) {
      const bucket = l.pickup_window_bucket || (() => {
        const diff = Math.max(0, Number(l.earliest_pickup_min || 0) - Number(ctx.repo.state.sim_clock?.sim_time_min || 0));
        if (diff <= 180) return '0-3h';
        if (diff <= 480) return '3-8h';
        return '8-18h';
      })();
      if (bucket !== lbFilterWindow) return false;
    }
    if (activeMatch) {
      const evalRes = evaluateFillInLoad({
        load: l,
        tractor: activeMatch.tractor,
        plan: activeMatch.plan,
        nowSimMin: nowSim,
        routing: ctx.routing,
        settings: ctx.repo.state.settings,
        minPhysFn: computeLoadMinPhysicalMin,
      });
      if (!evalRes.ok) return false;
      matchMetaById.set(l.board_id, evalRes);
    }
    return true;
  });
  filtered.sort((a, b) => {
    if (lbSortBy === 'revenue') return Number(b.revenue_usd || 0) - Number(a.revenue_usd || 0);
    if (lbSortBy === 'distance') return Number(a.road_distance_miles || 0) - Number(b.road_distance_miles || 0);
    return Number(a.earliest_pickup_min || 0) - Number(b.earliest_pickup_min || 0);
  });
  return { loads: filtered, matchMetaById, activeMatch };
}

function buildLoadBoardRowsHtml(ctx) {
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const { loads, matchMetaById } = getFilteredLoadBoardLoads(ctx);
  if (loads.length === 0) {
    return '<tr><td colspan="7" class="muted">No matching loads available right now. Adjust filters or wait for the next refresh.</td></tr>';
  }
  return loads.map((l) => {
    const isTanker = l.required_trailer_type === 'Tanker';
    const isReefer = l.required_trailer_type === 'Reefer';
    const isGrain = l.required_trailer_type === 'Grain';
    const typeBadge = isTanker
      ? `<span class="badge badge-info" style="font-size:11px;">Tanker · ${l.required_trailer_subtype || 'Food Grade'}</span>`
      : isReefer
        ? `<span class="badge badge-info" style="font-size:11px;">Reefer · ${l.temp_mode || 'Chilled'}</span>`
        : isGrain
          ? `<span class="badge badge-info" style="font-size:11px;">Grain Hopper</span>`
          : `<span class="badge badge-info" style="font-size:11px;">Dry Van</span>`;
    const classBadge = l.dedicated_only
      ? '<span class="badge badge-warn" style="font-size:11px;">Dedicated</span>'
      : '<span class="badge badge-ok" style="font-size:11px;">LTL</span>';
    const cargoTxt = isTanker
      ? `${Number(l.weight_lbs).toLocaleString()} lbs · ${Number(l.volume_gal || 0).toLocaleString()} gal`
      : isGrain
        ? `${Number(l.weight_lbs).toLocaleString()} lbs · ${Number(l.volume_cuft || 0).toLocaleString()} cu ft`
        : `${Number(l.weight_lbs).toLocaleString()} lbs · ${Number(l.volume_cuft || 0).toLocaleString()} cu ft · ${l.pallet_count} plt`;
    const pickupInMin = Math.max(0, Math.round(Number(l.earliest_pickup_min || 0) - nowSim));
    const pickupTxt = pickupInMin <= 0
      ? 'Ready Now'
      : (pickupInMin >= 60 ? `${Math.floor(pickupInMin / 60)}h ${pickupInMin % 60}m` : `${pickupInMin}m`);
    const expBadge = pickupInMin <= 30
      ? `<span class="badge badge-warn" style="font-size:11px;">${pickupTxt}</span>`
      : `<span class="muted" style="font-size:11px;">${pickupTxt}</span>`;
    const rpm = l.road_distance_miles > 0 ? (Number(l.revenue_usd || 0) / Number(l.road_distance_miles)).toFixed(2) : '0.00';
    return `
      <tr>
        <td>
          <strong>${l.commodity}</strong>${Array.isArray(l.market_tags) && l.market_tags.length ? ' ' + l.market_tags.map((t) => `<span class="market-tag">${t}</span>`).join(' ') : ''}
          <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px;">${typeBadge} ${classBadge}</div>
        </td>
        <td><strong>${l.origin_terminal} → ${l.destination_terminal}</strong><div class="muted" style="font-size:11px;">${l.road_distance_miles} mi</div>${(() => {
          const fm = matchMetaById.get(l.board_id);
          if (!fm) return '';
          const slackH = Math.floor(fm.slack_min / 60);
          const slackM = fm.slack_min % 60;
          const slackTxt = slackH > 0 ? `${slackH}h ${slackM}m` : `${slackM}m`;
          const dhTxt = fm.dh_after_miles === 0
            ? `0 mi DH to ${fm.target_terminal}`
            : `DH ${fm.dh_after_miles} mi → ${fm.target_terminal}${fm.saved_deadhead_miles > 0 ? ` (saves ${fm.saved_deadhead_miles} mi)` : ''}`;
          return `<div style="margin-top:3px;"><span class="badge badge-ok" style="font-size:10px;">${dhTxt} · Slack ${slackTxt}</span></div>`;
        })()}</td>
        <td>${cargoTxt}<div class="muted" style="font-size:11px;">Value: $${Number(l.declared_value_usd || 0).toLocaleString()}</div></td>
        <td style="font-size:12px;">${l.appointment_type ? `<span class="badge ${l.appointment_type === 'Appt' ? 'badge-info' : 'badge-ok'}" style="font-size:10px;margin-right:4px;">${l.appointment_type}</span>` : ''}P: ${formatSimClock(l.earliest_pickup_min)}${l.pickup_window_end_min != null ? ` – ${formatSimClock(l.pickup_window_end_min)}` : ''}<br/><span class="muted">D: ${l.delivery_earliest_min != null ? `${formatSimClock(l.delivery_earliest_min)} – ` : 'Due '}${formatSimClock(l.delivery_due_min)}</span></td>
        <td><strong>${formatUsd(l.revenue_usd)}</strong><div class="muted" style="font-size:11px;">$${rpm}/mi</div></td>
        <td>${expBadge}</td>
        <td><button type="button" class="btn btn-primary btn-sm accept-lb-btn" data-board-id="${l.board_id}">Accept Load</button></td>
      </tr>`;
  }).join('');
}

export function refreshLoadBoardPanel(container, ctx, forceRerender = false) {
  if (!container) return;
  const tbody = container.querySelector('#loadBoardTbody');
  if (!tbody) return;
  const totalCount = (ctx.repo.state.load_board?.loads || []).length;
  const countEl = container.querySelector('#loadBoardCount');
  if (countEl) countEl.textContent = String(totalCount);
  const nextRefillEl = container.querySelector('#loadBoardNextRefill');
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const nextRefill = Number(ctx.repo.state.load_board?.next_refill_min || nowSim);
  if (nextRefillEl) nextRefillEl.textContent = `${Math.max(0, Math.round(nextRefill - nowSim))}m`;
  const nowMinInt = String(Math.floor(nowSim));
  const idsSig = (ctx.repo.state.load_board?.loads || []).map((l) => l.board_id).join(',');
  if (forceRerender || tbody.dataset.lastIds !== idsSig || tbody.dataset.lastMin !== nowMinInt) {
    const scrollWrap = container.querySelector('#loadBoardScrollWrap');
    const prevScroll = scrollWrap ? scrollWrap.scrollTop : 0;
    tbody.innerHTML = buildLoadBoardRowsHtml(ctx);
    tbody.dataset.lastCount = String(totalCount);
    tbody.dataset.lastIds = idsSig;
    tbody.dataset.lastMin = nowMinInt;
    if (scrollWrap) scrollWrap.scrollTop = prevScroll;
  }
}

export function buildLoadBoardCardHtml(ctx) {
  const total = (ctx.repo.state.load_board?.loads || []).length;
  const nowSim = Number(ctx.repo.state.sim_clock?.sim_time_min || 0);
  const nextRefill = Number(ctx.repo.state.load_board?.next_refill_min || nowSim);
  const refillIn = Math.max(0, Math.round(nextRefill - nowSim));
  const termList = ctx.terminals || [];
  const origOpts = `<option value="">All Origins</option>` + termList.map((t) => `<option value="${t.code}" ${lbFilterOrigin === t.code ? 'selected' : ''}>${t.code}</option>`).join('');
  const destOpts = `<option value="">All Dest</option>` + termList.map((t) => `<option value="${t.code}" ${lbFilterDest === t.code ? 'selected' : ''}>${t.code}</option>`).join('');
  return `
    <div class="card" id="loadBoardCard">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
        <div>
          <h2 style="margin:0;">Load Board (<span id="loadBoardCount">${total}</span>)</h2>
          <span class="muted" style="font-size:12px;">Live California freight pool · Next refill in <strong id="loadBoardNextRefill">${refillIn}m</strong> · Unclaimed loads may disappear at any time as competitors book them.</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <select id="lbFilterOrigin" style="padding:4px 8px;font-size:12px;">${origOpts}</select>
          <select id="lbFilterDest" style="padding:4px 8px;font-size:12px;">${destOpts}</select>
          <select id="lbFilterType" style="padding:4px 8px;font-size:12px;">
            <option value="" ${lbFilterType === '' ? 'selected' : ''}>All Types</option>
            <option value="Dry Van" ${lbFilterType === 'Dry Van' ? 'selected' : ''}>Dry Van</option>
            <option value="Reefer" ${lbFilterType === 'Reefer' ? 'selected' : ''}>Reefer</option>
            <option value="Tanker" ${lbFilterType === 'Tanker' ? 'selected' : ''}>Tanker</option>
            <option value="Grain" ${lbFilterType === 'Grain' ? 'selected' : ''}>Grain</option>
          </select>
          <select id="lbFilterTemp" style="padding:4px 8px;font-size:12px;">
            <option value="" ${lbFilterTemp === '' ? 'selected' : ''}>All Temps</option>
            <option value="Ambient" ${lbFilterTemp === 'Ambient' ? 'selected' : ''}>Ambient</option>
            <option value="Chilled" ${lbFilterTemp === 'Chilled' ? 'selected' : ''}>Chilled</option>
            <option value="Frozen" ${lbFilterTemp === 'Frozen' ? 'selected' : ''}>Frozen</option>
          </select>
          <select id="lbFilterMatchPlan" style="padding:4px 8px;font-size:12px;">
            <option value="">Match Plan: Off</option>
            ${getScheduledPlansForMatch(ctx.repo.state).map((m) => {
              const inMin = Math.max(0, Math.round(m.target_start_min - nowSim));
              const inTxt = inMin >= 60 ? `${Math.floor(inMin / 60)}h ${inMin % 60}m` : `${inMin}m`;
              return `<option value="${m.plan_code}" ${lbFilterMatchPlan === m.plan_code ? 'selected' : ''}>${m.tractor.unit_number} · ${m.plan_code} (${m.target_terminal} in ${inTxt})</option>`;
            }).join('')}
          </select>
          <select id="lbFilterWindow" style="padding:4px 8px;font-size:12px;">
            <option value="" ${lbFilterWindow === '' ? 'selected' : ''}>All Windows</option>
            <option value="0-3h" ${lbFilterWindow === '0-3h' ? 'selected' : ''}>0–3h (Spot)</option>
            <option value="3-8h" ${lbFilterWindow === '3-8h' ? 'selected' : ''}>3–8h (Today)</option>
            <option value="8-18h" ${lbFilterWindow === '8-18h' ? 'selected' : ''}>8–18h (Next Day)</option>
          </select>
          <select id="lbSortBy" style="padding:4px 8px;font-size:12px;">
            <option value="pickup" ${lbSortBy === 'pickup' ? 'selected' : ''}>Sort: Soonest Pickup</option>
            <option value="revenue" ${lbSortBy === 'revenue' ? 'selected' : ''}>Sort: Revenue</option>
            <option value="distance" ${lbSortBy === 'distance' ? 'selected' : ''}>Sort: Shortest</option>
          </select>
        </div>
      </div>
      <div class="table-wrap" id="loadBoardScrollWrap" style="max-height:380px;overflow-y:auto;">
        <table>
          <thead><tr>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Commodity &amp; Class</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Route</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Cargo &amp; Value</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Pickup / Due</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Est. Pay</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Pickup In</th>
            <th style="position:sticky;top:0;z-index:2;background:var(--surface);">Action</th>
          </tr></thead>
          <tbody id="loadBoardTbody" data-last-count="${total}" data-last-ids="${(ctx.repo.state.load_board?.loads || []).map((l) => l.board_id).join(',')}" data-last-min="${Math.floor(nowSim)}">${buildLoadBoardRowsHtml(ctx)}</tbody>
        </table>
      </div>
    </div>
  `;
}
