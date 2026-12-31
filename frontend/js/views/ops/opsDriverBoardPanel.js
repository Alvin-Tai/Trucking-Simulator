/**
 * V7.0.2 Compact "Hire Drivers" Board Panel & "By Driver" Plan Table
 * - Recruiting board refreshes every 30 sim minutes (5-8 fluctuating candidates, NO driver_code)
 * - By Driver table displays ONLY the driver's custom employee code (e.g. DRV-01)
 */
import { ensureDriverBoard, hireDriverFromBoard, DRIVER_BOARD_REFRESH_MIN } from '../../services/driverService.js';
import { formatDurationShort } from '../../services/clockService.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildDriverBoardCardHtml(ctx) {
  const simTime = ctx.repo.state.sim_clock?.sim_time_min || 0;
  ensureDriverBoard(ctx.repo.state, ctx.terminals || [], simTime);
  const board = ctx.repo.state.driver_board || { last_refresh_min: 0, offers: [] };
  const offers = Array.isArray(board.offers) ? board.offers : [];
  const nextRefreshIn = Math.max(0, DRIVER_BOARD_REFRESH_MIN - (simTime - Number(board.last_refresh_min || 0)));

  const rows = offers.length === 0
    ? '<tr><td colspan="7" class="muted" style="text-align:center;">No candidates available right now.</td></tr>'
    : offers.map((o) => {
      const typeCls = o.type === 'OTR' ? 'badge-info' : 'badge-ok';
      const genderLabel = o.gender === 'Female' ? 'Female' : 'Male';
      return `<tr>
        <td><strong>${escapeHtml(o.name)}</strong></td>
        <td class="muted">${genderLabel}</td>
        <td><span class="badge ${typeCls}">${o.type}</span></td>
        <td><strong>${escapeHtml(o.home_terminal)}</strong></td>
        <td>${o.experience_years} yrs</td>
        <td>$${Number(o.driver_cpm || 0).toFixed(2)}/mi</td>
        <td style="text-align:right;"><button class="btn btn-primary btn-sm hire-driver-btn" data-board-id="${o.board_id}">Hire</button></td>
      </tr>`;
    }).join('');

  return `<div class="card" id="driverBoardCard" style="margin-bottom:14px;">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <div>
        <strong>Hire Drivers</strong>
        <span class="muted" style="font-size:12px;margin-left:8px;">Refreshes every ${DRIVER_BOARD_REFRESH_MIN}m · Next in ${formatDurationShort(nextRefreshIn)}</span>
      </div>
      <span class="badge badge-info">${offers.length} Candidates</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Candidate</th><th>Gender</th><th>Type</th><th>Home Terminal</th><th>Experience</th><th>Pay Rate</th><th style="text-align:right;">Action</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

export function bindDriverBoardActions(container, ctx, rerender) {
  container.querySelectorAll('.hire-driver-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const boardId = btn.dataset.boardId;
      const simTime = ctx.repo.state.sim_clock?.sim_time_min || 0;
      const res = hireDriverFromBoard(ctx.repo.state, boardId, simTime);
      if (res.error) {
        ctx.showBanner(res.error, 'error');
        return;
      }
      ctx.repo.persist();
      ctx.showBanner(`Hired ${res.driver.name} as ${res.driver.driver_code} (${res.driver.type} · Home ${res.driver.home_terminal}).`, 'success');
      if (rerender) rerender();
    });
  });
}

export function renderByDriverTableHtml(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const body = rows.map((r) => {
    const typeBadge = r.missingDriver
      ? '<span class="badge badge-err">No Driver</span>'
      : `<span class="badge ${r.driverType === 'OTR' ? 'badge-info' : 'badge-ok'}">${r.driverType}</span>`;
    const displayLabel = r.missingDriver ? 'Unassigned' : (r.driverCode || '—');
    const legsTxt = r.legs.join(' → ') || '—';
    const hosTxt = r.missingDriver
      ? '<span style="color:var(--danger);font-weight:600;">Blocked</span>'
      : `${Math.floor(r.hosRemainingDriveMin / 60)}h ${String(r.hosRemainingDriveMin % 60).padStart(2, '0')}m left`;
    return `<tr>
      <td><strong>${escapeHtml(displayLabel)}</strong> ${typeBadge}<div class="muted" style="font-size:11px;">Home: ${escapeHtml(r.homeTerminal)}</div></td>
      <td>${escapeHtml(r.tractor)}</td>
      <td>${escapeHtml(legsTxt)}</td>
      <td>${hosTxt}</td>
    </tr>`;
  }).join('');

  return `<div style="margin-top:14px;">
    <h4 style="margin:0 0 6px;">Driver Assignment Schedule (By Driver)</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Driver Code</th><th>Tractor</th><th>Assigned Legs</th><th>HOS Drive Left</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  </div>`;
}
