/**
 * V7.0.0 Compact "Hire Drivers" Board Panel (refreshes every 30 sim minutes, mirroring Load Board)
 */
import { ensureDriverBoard, hireDriverFromBoard, DRIVER_BOARD_REFRESH_MIN } from '../../services/driverService.js';
import { formatDurationShort } from '../../services/clockService.js';

export function buildDriverBoardCardHtml(ctx) {
  const simTime = ctx.repo.state.sim_clock?.sim_time_min || 0;
  ensureDriverBoard(ctx.repo.state, ctx.terminals || [], simTime);
  const board = ctx.repo.state.driver_board || { last_refresh_min: 0, offers: [] };
  const offers = Array.isArray(board.offers) ? board.offers : [];
  const nextRefreshIn = Math.max(0, DRIVER_BOARD_REFRESH_MIN - (simTime - Number(board.last_refresh_min || 0)));

  const rows = offers.length === 0
    ? '<tr><td colspan="6" class="muted" style="text-align:center;">No candidates available right now.</td></tr>'
    : offers.map((o) => {
      const typeCls = o.type === 'OTR' ? 'badge-info' : 'badge-ok';
      return `<tr>
        <td><strong>${o.name}</strong><div class="muted" style="font-size:11px;">${o.board_id}</div></td>
        <td><span class="badge ${typeCls}">${o.type}</span></td>
        <td><strong>${o.home_terminal}</strong></td>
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
          <tr><th>Candidate</th><th>Type</th><th>Home Terminal</th><th>Experience</th><th>Pay Rate</th><th style="text-align:right;">Action</th></tr>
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
      ctx.showBanner(`Hired ${res.driver.name} (${res.driver.type} · Home ${res.driver.home_terminal}).`, 'success');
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
    const legsTxt = r.legs.join(' → ') || '—';
    const hosTxt = r.missingDriver
      ? '<span style="color:var(--danger);font-weight:600;">Blocked</span>'
      : `${Math.floor(r.hosRemainingDriveMin / 60)}h ${String(r.hosRemainingDriveMin % 60).padStart(2, '0')}m left`;
    return `<tr>
      <td><strong>${r.driverName}</strong> ${typeBadge}<div class="muted" style="font-size:11px;">Home: ${r.homeTerminal}</div></td>
      <td>${r.tractor}</td>
      <td>${legsTxt}</td>
      <td>${hosTxt}</td>
    </tr>`;
  }).join('');

  return `<div style="margin-top:10px;">
    <div style="font-size:12px;font-weight:700;margin-bottom:4px;">By Driver</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Driver</th><th>Tractor</th><th>Assigned Legs</th><th>HOS Drive Left</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  </div>`;
}
