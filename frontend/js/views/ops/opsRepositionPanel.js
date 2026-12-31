import { formatMinutes, evaluateManualRepositionPlan } from '../../services/engineService.js';
import { formatSimClock, formatDurationShort } from '../../services/clockService.js';
import { buildByDriverPlanRows, findEligibleDriverForTractor } from '../../services/driverService.js';
import { renderByDriverTableHtml } from './opsDriverBoardPanel.js';
import { formatUsd, buildStopScheduleRows, setOpsMode, getRepoLegs, resetRepoLegs, ensureRepoLegsInitialized } from './opsShared.js';
import { initMap } from './opsMapLayer.js';

let currentRepoPlan = null;

export function clearRepoPreview() {
  currentRepoPlan = null;
}

export function renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender) {
  const repoLegs = getRepoLegs();
  const tractors = ctx.repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
  const trailers = ctx.repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.status === 'Available');
  const s = ctx.repo.state.settings;

  // Sequentially project tractor & trailer locations so chained legs see accurate co-located trailers
  const trkLoc = new Map(tractors.map((t) => [t.id, t.current_terminal]));
  const trlLoc = new Map(trailers.map((tr) => [tr.id, tr.current_terminal]));

  const legRows = repoLegs
    .map((leg, idx) => {
      const selectedTrkId = leg.tractor_unit_id ? Number(leg.tractor_unit_id) : null;
      const curOrigin = selectedTrkId && trkLoc.has(selectedTrkId) ? trkLoc.get(selectedTrkId) : null;

      // Filter trailers to only those currently at the same terminal as the selected tractor
      const matchingTrailers = curOrigin
        ? trailers.filter((tr) => trlLoc.get(tr.id) === curOrigin)
        : [];
      let selectedTrlId = leg.trailer_unit_id ? Number(leg.trailer_unit_id) : null;
      if (selectedTrlId && !matchingTrailers.some((tr) => tr.id === selectedTrlId)) {
        leg.trailer_unit_id = '';
        selectedTrlId = null;
        currentRepoPlan = null;
      }

      const trkOpts = tractors
        .map((t) => `<option value="${t.id}" ${selectedTrkId === t.id ? 'selected' : ''}>${t.unit_number} (${t.cab_type || 'Tractor'} · ${trkLoc.get(t.id)})</option>`)
        .join('');
      const trlOpts = `<option value="">None (Bobtail)</option>` + matchingTrailers
        .map((tr) => `<option value="${tr.id}" ${selectedTrlId === tr.id ? 'selected' : ''}>${tr.unit_number} (${trlLoc.get(tr.id)})</option>`)
        .join('');
      const destOpts = ctx.terminals
        .map((tm) => `<option value="${tm.code}" ${leg.destination_terminal === tm.code ? 'selected' : ''}>${tm.code} — ${tm.name}</option>`)
        .join('');
      const previewTrip = currentRepoPlan?.trips?.[idx];
      let liveHintHtml = '';
      if (previewTrip && Number.isFinite(Number(previewTrip.drive_min))) {
        const avgMph = Number(s?.avg_speed_mph) > 0 ? Number(s.avg_speed_mph) : 45;
        const baseDriveMin = Math.round((Number(previewTrip.empty_miles || 0) / avgMph) * 60);
        const diffMin = Math.round(Number(previewTrip.drive_min) - baseDriveMin);
        const deltaBadge = currentRepoPlan?._usesLiveTraffic
          ? (diffMin >= 10
              ? ` <span style="color:var(--danger);font-size:11px;font-weight:600;">(+${formatDurationShort(diffMin)} traffic)</span>`
              : diffMin <= -10
                ? ` <span style="color:#16a34a;font-size:11px;font-weight:600;">(${formatDurationShort(Math.abs(diffMin))} faster)</span>`
                : ' <span style="color:#16a34a;font-size:11px;">(live)</span>')
          : '';
        liveHintHtml = `<div style="font-size:11px;margin-top:2px;">Drive: <strong>${formatMinutes(previewTrip.drive_min)}</strong>${deltaBadge}</div>`;
      }
      const routeHint = previewTrip
        ? `${previewTrip.origin_terminal} → ${previewTrip.destination_terminal} (${previewTrip.empty_miles} mi · ${previewTrip.leg_type})${liveHintHtml}`
        : (curOrigin && leg.destination_terminal ? `${curOrigin} → ${leg.destination_terminal}` : '—');
      const costCell = previewTrip
        ? `<strong style="color:var(--danger);">-${formatUsd(previewTrip.cost_usd)}</strong>${(previewTrip.hotel_cost_usd || 0) > 0 ? `<div class="muted" style="font-size:11px;">incl. $${previewTrip.hotel_cost_usd} hotel</div>` : ''}`
        : '<span class="muted">—</span>';

      // Advance projected locations for subsequent legs
      if (selectedTrkId && leg.destination_terminal && curOrigin && leg.destination_terminal !== curOrigin) {
        trkLoc.set(selectedTrkId, leg.destination_terminal);
        if (selectedTrlId) trlLoc.set(selectedTrlId, leg.destination_terminal);
      }

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><select class="repo-trk" data-idx="${idx}">${trkOpts || '<option value="">No tractors</option>'}</select></td>
          <td><select class="repo-trl" data-idx="${idx}">${trlOpts}</select></td>
          <td><select class="repo-dest" data-idx="${idx}">${destOpts}</select></td>
          <td class="muted">${routeHint}</td>
          <td><button class="btn btn-danger btn-sm repo-del" data-idx="${idx}" ${repoLegs.length <= 1 ? 'disabled' : ''}>Delete</button></td>
          <td>${costCell}</td>
        </tr>`;
    })
    .join('');

  const summaryHtml = currentRepoPlan
    ? `<div class="kpi-row" style="margin-top:12px;">
        <div class="kpi"><div class="label">Total Legs</div><div class="val">${currentRepoPlan.trips.length}</div></div>
        <div class="kpi"><div class="label">Total Miles</div><div class="val">${currentRepoPlan.total_miles} mi</div></div>
        <div class="kpi"><div class="label">Makespan${currentRepoPlan._usesLiveTraffic ? ' (Live)' : ''}</div><div class="val">${formatMinutes(currentRepoPlan.makespan_min)}</div></div>
        <div class="kpi"><div class="label">Driver + Fuel${(currentRepoPlan.day_cab_recovery_cost_usd || 0) > 0 ? ' + Recovery' : ''}${(currentRepoPlan.day_cab_hotel_cost_usd || 0) > 0 ? ' + Hotel' : ''}</div><div class="val">${formatUsd(currentRepoPlan.total_driver_cost_usd)} + ${formatUsd(currentRepoPlan.total_fuel_cost_usd)}${(currentRepoPlan.day_cab_recovery_cost_usd || 0) > 0 ? ` + ${formatUsd(currentRepoPlan.day_cab_recovery_cost_usd)}` : ''}${(currentRepoPlan.day_cab_hotel_cost_usd || 0) > 0 ? ` + ${formatUsd(currentRepoPlan.day_cab_hotel_cost_usd)}` : ''}</div></div>
        <div class="kpi"><div class="label">Total Cost</div><div class="val" style="color:var(--danger);">-${formatUsd(currentRepoPlan.total_cost_usd)}</div></div>
      </div>
      ${renderByDriverTableHtml(buildByDriverPlanRows(currentRepoPlan.trips, ctx.repo.state, ctx.repo.state.sim_clock?.sim_time_min || 0))}`
    : '<p class="muted" style="margin-top:10px;">Configure legs above, then click <strong>Calculate Cost &amp; Preview</strong>. Editing any row clears the preview until recalculated.</p>';

  container.innerHTML = `
    ${modeSwitcher}

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;">Equipment Repositioning (Empty / Bobtail)</h2>
          <p class="muted" style="margin:4px 0 0;">Move tractors alone (<strong>Bobtail</strong>) or pull empty trailers (<strong>Empty</strong>) at the same terminal. Day Cab: &le; <strong>${s.day_cab_short_recovery_miles ?? 100} mi</strong> recovery ($${s.day_cab_short_recovery_rate_usd_per_mile ?? 2}/mi, capped at $${s.day_cab_hotel_fee_usd ?? 150}); &gt; ${s.day_cab_short_recovery_miles ?? 100} mi hotel +$${s.day_cab_hotel_fee_usd ?? 150}; hard max <strong>${s.day_cab_hard_max_miles || 450} mi</strong>.</p>
        </div>
        <div class="row-actions">
          <button id="repoAddLegBtn" class="btn btn-secondary">+ Add Leg</button>
          <button id="repoPreviewBtn" class="btn btn-primary" ${tractors.length === 0 ? 'disabled' : ''}>Calculate Cost &amp; Preview</button>
          <button id="repoSaveBtn" class="btn btn-primary" ${currentRepoPlan ? '' : 'disabled'}>Start Reposition</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Tractor</th><th>Trailer (Same Terminal)</th><th>Destination</th><th>Route Preview</th><th>Action</th><th>Est. Cost</th></tr></thead>
          <tbody>${legRows}</tbody>
        </table>
      </div>
      ${summaryHtml}
    </div>

    <details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;user-select:none;">Completed Dispatch History (${ctx.repo.state.dispatch_history.length})</summary>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Plan</th><th>Status</th><th>Trips</th><th>Late</th><th>Revenue</th><th>Driver</th><th>Fuel</th><th>Profit</th></tr></thead>
          <tbody>${historyRows || '<tr><td colspan="8" class="muted">No saved dispatch snapshots yet.</td></tr>'}</tbody>
        </table>
      </div>
    </details>
  `;

  initMap(container.querySelector('#opsMap'), ctx);

  container.querySelector('#modeFreightBtn')?.addEventListener('click', () => {
    setOpsMode('freight');
    if (rerender) rerender();
  });
  container.querySelector('#modeRepoBtn')?.addEventListener('click', () => {
    setOpsMode('reposition');
    if (rerender) rerender();
  });
  container.querySelector('#modeActiveBtn')?.addEventListener('click', () => {
    setOpsMode('active');
    if (rerender) rerender();
  });

  const invalidate = () => {
    currentRepoPlan = null;
  };

  container.querySelectorAll('.repo-trk').forEach((sel) => {
    sel.addEventListener('change', () => {
      repoLegs[Number(sel.dataset.idx)].tractor_unit_id = sel.value ? Number(sel.value) : '';
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
    });
  });
  container.querySelectorAll('.repo-trl').forEach((sel) => {
    sel.addEventListener('change', () => {
      repoLegs[Number(sel.dataset.idx)].trailer_unit_id = sel.value ? Number(sel.value) : '';
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
    });
  });
  container.querySelectorAll('.repo-dest').forEach((sel) => {
    sel.addEventListener('change', () => {
      repoLegs[Number(sel.dataset.idx)].destination_terminal = sel.value;
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
    });
  });
  container.querySelectorAll('.repo-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      repoLegs.splice(Number(btn.dataset.idx), 1);
      if (repoLegs.length === 0) ensureRepoLegsInitialized(ctx);
      invalidate();
      renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
    });
  });

  container.querySelector('#repoAddLegBtn')?.addEventListener('click', () => {
    const firstTrk = tractors[0];
    const altTerm = ctx.terminals.find((t) => t.code !== firstTrk?.current_terminal)?.code || ctx.terminals[0]?.code || 'SD';
    repoLegs.push({ tractor_unit_id: firstTrk?.id || '', trailer_unit_id: '', destination_terminal: altTerm });
    invalidate();
    renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
  });

  container.querySelector('#repoPreviewBtn')?.addEventListener('click', () => {
    try {
      const liveTravelMap = ctx.roadGraph
        ? ctx.roadGraph.buildLiveTravelMinutesMap((ctx.terminals || []).map((t) => t.code))
        : null;
      currentRepoPlan = evaluateManualRepositionPlan({
        legs: repoLegs,
        tractorsInput: tractors,
        trailersInput: trailers,
        distanceLookup: (a, b) => (ctx.roadGraph
          ? ctx.roadGraph.getDistance(a, b, { mode: 'time' })
          : ctx.routing.getDistance(a, b)),
        settings: {
          ...ctx.repo.state.settings,
          live_travel_minutes_map: liveTravelMap
        }
      });
      currentRepoPlan._usesLiveTraffic = Boolean(liveTravelMap);
      const liveTag = liveTravelMap ? ' (live traffic & closures applied)' : '';
      ctx.showBanner(`Reposition preview ready: ${currentRepoPlan.trips.length} leg(s), total cost ${formatUsd(currentRepoPlan.total_cost_usd)}${liveTag}.`, 'success');
      renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
    } catch (err) {
      currentRepoPlan = null;
      ctx.showBanner(err.message, 'error');
      renderRepositionMode(container, ctx, modeSwitcher, historyRows, rerender);
    }
  });

  container.querySelector('#repoSaveBtn')?.addEventListener('click', () => {
    if (!currentRepoPlan) return;
    try {
      const started = ctx.repo.startDispatch(currentRepoPlan);
      currentRepoPlan = null;
      resetRepoLegs();
      setOpsMode('active');
      if (ctx.repo.state.settings?.enable_hos) {
        const simNowChk = ctx.repo.state.sim_clock?.sim_time_min || 0;
        for (const t of currentRepoPlan.trips || []) {
          const trk = ctx.repo.state.equipment_units.find((u) => u.id === t.tractor_unit_id);
          if (!findEligibleDriverForTractor(ctx.repo.state, trk, simNowChk)) {
            ctx.showBanner(`Cannot start: no eligible driver available at ${trk?.current_terminal || '?'} for ${trk?.unit_number || 'tractor'}.`, 'error');
            return;
          }
        }
      }
      ctx.showBanner(`Started ${started.plan_code} (Reposition) at ${formatSimClock(started.started_at_min)}. Assigned units are now In Transit.`, 'success');
      ctx.renderAll();
    } catch (err) {
      ctx.showBanner(err.message, 'error');
    }
  });
}

