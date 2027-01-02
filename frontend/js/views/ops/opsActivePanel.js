import { formatMinutes, buildTractorTerminalStops } from '../../services/engineService.js';
import { formatSimClock, formatDurationShort, getTractorLiveState, getOrderLiveState, canCancelActiveDispatch } from '../../services/clockService.js';
import { formatRestingLiveLines, getLiveDriverHosAt } from '../../services/hosService.js';
import { formatUsd, getOpsMode, setOpsMode, ensureRepoLegsInitialized } from './opsShared.js';
import { getTerminalQueueWait } from '../../services/terminalGateService.js';
import { initMap } from './opsMapLayer.js';

const activeCardViewMode = {}; // { [planCode]: 'tractor' | 'order' }

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildActiveDispatchesInnerHtml(ctx) {
  const active = ctx.repo.state.active_dispatches || [];
  const simTime = ctx.repo.state.sim_clock?.sim_time_min || 0;
  if (active.length === 0) {
    return '<p class="muted">No active dispatches right now. Start a plan from <strong>Freight Dispatch</strong> or <strong>Equipment Repositioning</strong> to monitor live progress here.</p>';
  }

  return active.map((plan) => {
    const startAt = Number(plan.started_at_min || 0);
    const endAt = Number(plan.end_at_min || startAt);
    const totalSpan = Math.max(1, endAt - startAt);
    const overallPct = Math.min(100, Math.max(0, Math.round(((simTime - startAt) / totalSpan) * 100)));
    const remainingMin = Math.max(0, endAt - simTime);
    const isFreight = plan.plan_kind !== 'Reposition';
    const viewMode = isFreight ? (activeCardViewMode[plan.plan_code] || 'tractor') : 'tractor';

    const tractorIds = Array.from(new Set((plan.trips || []).map((t) => t.tractor_unit_id).filter((id) => id != null)));
    const roadGraph = ctx.roadGraph || null;
    const pathCache = new Map();
    const getCachedPath = (orig, dest) => {
      if (!roadGraph || !orig || !dest || orig === dest) return null;
      const key = `${orig}->${dest}`;
      if (!pathCache.has(key)) {
        try { pathCache.set(key, roadGraph.findShortestPath(orig, dest, { mode: 'time' })); }
        catch { pathCache.set(key, null); }
      }
      return pathCache.get(key);
    };
    const getLiveLegInfo = (tid) => {
      if (!roadGraph) return null;
      const legs = (plan.trips || [])
        .filter((t) => t.tractor_unit_id === tid)
        .sort((a, b) => (a.start_min ?? 0) - (b.start_min ?? 0));
      for (const leg of legs) {
        const dep = leg.start_min != null ? Number(leg.start_min) : null;
        const arr = leg.arrive_min != null ? Number(leg.arrive_min) : null;
        if (dep == null || arr == null || arr <= dep) continue;
        if (simTime >= dep && simTime < arr) {
          const p = getCachedPath(leg.origin_terminal, leg.destination_terminal);
          if (!p) return null;
          const frac = Math.min(1, Math.max(0, (simTime - dep) / (arr - dep)));
          const distMi = p.distance_miles * frac;
          const destQueueMin = getTerminalQueueWait(ctx.repo.state, leg.destination_terminal, simTime);
          const pos = roadGraph.describeEdgePosition(p, distMi, null, destQueueMin);
          const remMin = roadGraph.estimateRemainingMinutes(p, distMi);
          const edgePos = roadGraph.getPositionAlongPath(p, distMi);
          const liveEdge = edgePos?.edge_id ? roadGraph.edges.get(edgePos.edge_id) : null;
          const weatherText = liveEdge?.weather_label ? `${liveEdge.weather_icon || ''} ${liveEdge.weather_label}`.trim() : '';
          return { pos, remMin, weatherText, origin: leg.origin_terminal, dest: leg.destination_terminal };
        }
      }
      return null;
    };

    const tractorRows = tractorIds.map((tid) => {
      const unit = ctx.repo.state.equipment_units.find((u) => u.id === tid);
      const tNum = unit?.unit_number || (plan.trips || []).find((t) => t.tractor_unit_id === tid)?.tractor_unit_number || `Tractor #${tid}`;
      const st = getTractorLiveState(plan, tid, simTime);
      const liveRoad = st.phase === 'Driving' ? getLiveLegInfo(tid) : null;
      const closureSt = (st.phase === 'Driving' && ctx.dispatchClosureStatus) ? (ctx.dispatchClosureStatus.get(tid) || null) : null;
      const tripsForTid = (plan.trips || [])
        .filter((t) => Number(t.tractor_unit_id) === Number(tid))
        .sort((a, b) => (a.start_min ?? 0) - (b.start_min ?? 0));
      const tripForTid = tripsForTid.find((t) => t.start_min != null && t.end_min != null && simTime >= Number(t.start_min) && simTime < Number(t.end_min))
        || tripsForTid[0]
        || null;
      const assignedDrv = tripForTid?.driver_id != null
        ? (ctx.repo.state.drivers || []).find((d) => Number(d.id) === Number(tripForTid.driver_id))
        : (ctx.repo.state.drivers || []).find((d) => Number(d.assigned_tractor_id) === Number(tid));
      const drvLabel = assignedDrv?.driver_code
        ? assignedDrv.driver_code
        : (tripForTid?.driver_code || '—');
      const liveHos = assignedDrv ? getLiveDriverHosAt(assignedDrv, active, simTime) : null;
      const restInfo = liveHos?.isResting
        ? { reason: liveHos.restReason || '10h Off-Duty', locationText: liveHos.restLocation || '', untilMin: liveHos.restUntilMin }
        : null;
      return { tNum, drvLabel, st, liveRoad, closureSt, restInfo };
    });

    const phaseCounts = {};
    for (const r of tractorRows) {
      phaseCounts[r.st.phase] = (phaseCounts[r.st.phase] || 0) + 1;
    }
    const countsText = Object.entries(phaseCounts).map(([k, v]) => `${v} ${k}`).join(' · ');

    const bodyHtml = viewMode === 'order' && isFreight
      ? `<div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>Order</th><th>Commodity</th><th>Detail</th><th>Route</th><th>Live Status</th><th>Progress</th><th>ETA vs Deadline</th></tr></thead>
            <tbody>
              ${(plan.order_schedules || []).map((os) => {
                const st = getOrderLiveState(plan, os, simTime);
                let liveEtaMin = st.eta_min;
                if (roadGraph && st.phase === 'Driving' && os.origin_terminal && os.destination_terminal) {
                  const p = getCachedPath(os.origin_terminal, os.destination_terminal);
                  if (p) {
                    const frac = Math.min(1, Math.max(0, (Number(st.pct) || 0) / 100));
                    const dynRem = roadGraph.estimateRemainingMinutes(p, p.distance_miles * frac);
                    if (Number.isFinite(dynRem) && dynRem >= 0) {
                      liveEtaMin = Math.round(simTime + dynRem);
                    }
                  }
                }
                const isLate = os.deadline_min != null && liveEtaMin > os.deadline_min + 1e-3;
                const ordObj = (ctx.repo.state.freight_orders || []).find((o) => o.load_id === os.load_id || o.id === os.order_id);
                const commodity = ordObj?.commodity || os.commodity || '—';
                const cargoTxt = !ordObj
                  ? (os.weight_lbs != null ? `${Number(os.weight_lbs).toLocaleString()} lbs` : '—')
                  : ordObj.required_trailer_type === 'Tanker'
                    ? `${Number(ordObj.weight_lbs || 0).toLocaleString()} lbs · ${Number(ordObj.volume_gal || 0).toLocaleString()} gal (${ordObj.required_trailer_subtype || 'Food Grade'})`
                    : ordObj.required_trailer_type === 'Grain'
                      ? `${Number(ordObj.weight_lbs || 0).toLocaleString()} lbs · ${Number(ordObj.volume_cuft || 0).toLocaleString()} cu ft · <span class="badge badge-warn" style="font-size:0.7rem;">Dedicated</span>`
                      : `${Number(ordObj.weight_lbs || 0).toLocaleString()} lbs · ${Number(ordObj.volume_cuft || 0).toLocaleString()} cu ft · ${Number(ordObj.pallet_count || 0)} plt${ordObj.required_trailer_type === 'Reefer' ? ` · <span class="badge badge-info" style="font-size:0.7rem;">${ordObj.temp_mode || 'Chilled'}</span>` : ''}${ordObj.dedicated_only ? ' · <span class="badge badge-warn" style="font-size:0.7rem;">Dedicated</span>' : ''}`;
                return `<tr>
                  <td><strong>${os.load_id}</strong></td>
                  <td>${commodity}</td>
                  <td>${cargoTxt}</td>
                  <td>${os.origin_terminal} → ${os.destination_terminal}</td>
                  <td><span class="badge ${st.badgeCls}">${st.label}</span></td>
                  <td>${st.pct}%</td>
                  <td style="${isLate ? 'color:var(--danger);font-weight:600;' : ''}">${formatSimClock(liveEtaMin)} / ${formatSimClock(os.deadline_min)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`
      : `<div class="table-wrap" style="margin-top:10px;">
          <table>
            <thead><tr><th>Tractor</th><th>Driver</th><th>Live Phase</th><th>Trailer</th>${isFreight ? '<th>Orders</th>' : ''}<th>Progress</th><th>Next Milestone</th></tr></thead>
            <tbody>
              ${tractorRows.map(({ tNum, drvLabel, st, liveRoad, closureSt, restInfo }) => {
                const restingFormatted = restInfo ? formatRestingLiveLines(restInfo) : null;
                const isPlanScheduled = plan.status === 'Scheduled';
                const schedStartMin = Number(plan.start_at_min ?? simTime);
                const schedWaitMin = Math.max(0, Math.round(schedStartMin - simTime));
                const badgeHtml = isPlanScheduled
                  ? `<span class="badge ${plan.delayed_start ? 'badge-danger' : 'badge-ok'}">${plan.delayed_start ? 'Delayed Start' : `Scheduled · ${formatSimClock(schedStartMin, false)}`}</span>`
                  : restingFormatted
                  ? `<span class="badge badge-info">${escapeHtml(restingFormatted.badge)}</span>`
                  : closureSt?.status === 'detouring'
                  ? `<span class="badge ${st.badgeCls}">${st.label}</span> <span class="badge badge-warn" style="margin-left:4px;">Detouring</span>`
                  : closureSt?.status === 'holding'
                    ? `<span class="badge badge-warn">Holding</span>`
                    : closureSt?.status === 'trapped'
                      ? `<span class="badge badge-danger">Trapped</span>`
                      : `<span class="badge ${st.badgeCls}">${st.label}</span>`;
                const subNote = isPlanScheduled
                  ? (plan.delayed_start ? (plan.delayed_reason || 'Waiting for equipment/driver from prior run') : 'Reserved window · Available for short fill-in')
                  : restingFormatted
                  ? restingFormatted.line1
                  : (closureSt
                    ? `${closureSt.highway} (${closureSt.direction}) · ${closureSt.reason}${closureSt.end_min != null ? ` · Est. ${formatSimClock(closureSt.end_min, false)}` : ''}`
                    : (liveRoad?.pos?.text || ''));
                const wxLine = restingFormatted
                  ? (restingFormatted.line2 ? `<div class="muted" style="font-size:11px;margin-top:2px;">${escapeHtml(restingFormatted.line2)}</div>` : '')
                  : (liveRoad?.weatherText ? `<div class="muted" style="font-size:11px;margin-top:2px;">Weather: ${escapeHtml(liveRoad.weatherText)}</div>` : '');
                return `<tr>
                <td><strong>${tNum}</strong></td>
                <td>${escapeHtml(drvLabel)}</td>
                <td>${badgeHtml}${subNote ? `<div class="muted" style="font-size:11px;margin-top:3px;">${escapeHtml(subNote)}</div>` : ''}${wxLine}</td>
                <td>${st.trailer || '<span class="muted">None</span>'}</td>
                ${isFreight ? `<td>${st.orders && st.orders.length > 0 ? st.orders.join(', ') : '<span class="muted">—</span>'}</td>` : ''}
                <td>${isPlanScheduled ? 0 : st.pct}%</td>
                <td class="muted">${isPlanScheduled ? `Starts in ${formatDurationShort(schedWaitMin)}` : (st.phase === 'Done' ? 'Completed' : formatDurationShort(liveRoad?.remMin ?? st.remaining_min))}</td>
              </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;

    const cancellable = canCancelActiveDispatch(plan, simTime);
    const cancelBtnHtml = cancellable
      ? `<button type="button" class="btn btn-danger btn-sm active-cancel-btn" data-plan="${plan.plan_code}">Cancel Dispatch</button>`
      : '';
    const toggleHtml = isFreight
      ? `<div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn btn-sm ${viewMode === 'tractor' ? 'btn-primary' : 'btn-secondary'} active-view-toggle" data-plan="${plan.plan_code}" data-view="tractor">By Tractor</button>
          <button type="button" class="btn btn-sm ${viewMode === 'order' ? 'btn-primary' : 'btn-secondary'} active-view-toggle" data-plan="${plan.plan_code}" data-view="order">By Order</button>
        </div>`
      : '';

    return `
      <div class="card" style="background:rgba(255,255,255,0.02);border-color:var(--border);margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <strong>${plan.plan_code}</strong>
            <span class="badge ${isFreight ? 'badge-info' : 'badge-warn'}" style="margin-left:6px;">${plan.plan_kind}</span>
            ${plan.status === 'Scheduled'
              ? `<span class="badge ${plan.delayed_start ? 'badge-danger' : 'badge-ok'}" style="margin-left:6px;">${plan.delayed_start ? 'Delayed Start' : 'Scheduled'}</span>`
              : ''}
            <span class="muted" style="margin-left:8px;font-size:12px;">${plan.status === 'Scheduled'
              ? `Starts in ${formatDurationShort(Math.max(0, Math.round(Number(plan.start_at_min || 0) - simTime)))} · Reserved`
              : (countsText || 'In Progress')}</span>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <span class="muted" style="font-size:12px;">ETA: <strong>${formatSimClock(endAt)}</strong> (${formatDurationShort(remainingMin)} left) · <strong>${overallPct}%</strong></span>
            ${cancelBtnHtml}
            ${toggleHtml}
          </div>
        </div>
        <div class="active-progress-track">
          <div class="active-progress-fill" style="width:${overallPct}%;"></div>
        </div>
        ${bodyHtml}
      </div>
    `;
  }).join('');
}

function bindActiveToggles(container, ctx) {
  container.querySelectorAll('.active-view-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.plan;
      const mode = btn.dataset.view;
      if (code && (mode === 'tractor' || mode === 'order')) {
        activeCardViewMode[code] = mode;
        refreshActiveDispatchesPanel(container, ctx);
      }
    });
  });
  container.querySelectorAll('.active-cancel-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.plan;
      if (!code) return;
      try {
        ctx.repo.cancelActiveDispatch(code);
        ctx.showBanner(`Cancelled ${code}. Equipment released and orders returned to Open.`, 'success');
        ctx.renderAll();
      } catch (err) {
        ctx.showBanner(err.message, 'error');
      }
    });
  });
}

export function refreshActiveDispatchesPanel(container, ctx) {
  if (!container) return;
  const countEl = container.querySelector('#activeModeCount');
  if (countEl) countEl.textContent = String((ctx.repo.state.active_dispatches || []).length);
  if (getOpsMode() !== 'active') return;
  const box = container.querySelector('#activeDispatchesBox');
  if (!box) return;
  box.innerHTML = buildActiveDispatchesInnerHtml(ctx);
  bindActiveToggles(container, ctx);
}

export function renderActiveDispatchesMode(container, ctx, modeSwitcher, historyRows, rerender) {
  container.innerHTML = `
    ${modeSwitcher}
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <h2 style="margin:0;">Active Dispatches</h2>
        <span class="muted" style="font-size:12px;">Live view updates automatically with the global simulation clock in the top header.</span>
      </div>
      <div id="activeDispatchesBox">${buildActiveDispatchesInnerHtml(ctx)}</div>
    </div>
    <details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;user-select:none;">Completed Dispatch History (${ctx.repo.state.dispatch_history.length})</summary>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Plan</th><th>Status</th><th>Legs</th><th>Late Orders</th><th>Revenue</th><th>Driver Cost</th><th>Fuel Cost</th><th>Est. Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="8" class="muted">No completed dispatches yet.</td></tr>'}</tbody>
        </table>
      </div>
    </details>
  `;

  initMap(container.querySelector('#opsMap'), ctx);
  bindActiveToggles(container, ctx);

  container.querySelector('#modeFreightBtn')?.addEventListener('click', () => {
    setOpsMode('freight');
    if (rerender) rerender();
  });
  container.querySelector('#modeRepoBtn')?.addEventListener('click', () => {
    setOpsMode('reposition');
    ensureRepoLegsInitialized(ctx);
    if (rerender) rerender();
  });
  container.querySelector('#modeActiveBtn')?.addEventListener('click', () => {
    setOpsMode('active');
    if (rerender) rerender();
  });
}
