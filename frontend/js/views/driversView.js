/**
 * V7.0.1 Top-Level "Drivers" Tab (10th module, placed next to Dealer)
 * Hosts the 30-minute refreshing Hire Drivers board + compact roster overview.
 */
import { buildDriverBoardCardHtml, bindDriverBoardActions } from './ops/opsDriverBoardPanel.js';

export function renderDriversView(container, ctx) {
  const drivers = Array.isArray(ctx.repo.state.drivers) ? ctx.repo.state.drivers : [];
  const localCnt = drivers.filter((d) => d.type === 'Local').length;
  const otrCnt = drivers.filter((d) => d.type === 'OTR').length;
  const drivingCnt = drivers.filter((d) => d.status === 'Driving').length;
  const availCnt = drivers.filter((d) => d.status === 'Available').length;

  container.innerHTML = `
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div>
          <h2 style="margin:0;">Driver Recruiting</h2>
          <p class="muted" style="margin:4px 0 0;">
            Recruit <strong>Local</strong> (Day Cab · slip-seat at home terminal · 150 air-mile short-haul exempt) and <strong>OTR</strong> (Sleeper · 1:1 fixed assignment) drivers. HOS is strictly enforced and bound to each driver.
          </p>
        </div>
        <div class="kpi-row" style="margin:0;gap:8px;">
          <span class="badge badge-info">Total: ${drivers.length}</span>
          <span class="badge badge-ok">Local: ${localCnt}</span>
          <span class="badge badge-info">OTR: ${otrCnt}</span>
          <span class="badge badge-ok">Available: ${availCnt}</span>
          ${drivingCnt > 0 ? `<span class="badge badge-warn">Driving: ${drivingCnt}</span>` : ''}
        </div>
      </div>
    </div>
    ${buildDriverBoardCardHtml(ctx)}
    <p class="muted" style="font-size:12px;margin:4px 2px;">
      Tip: View full roster, live HOS clocks, and OTR tractor assignments under <strong>Fleet → Drivers</strong>.
    </p>
  `;

  bindDriverBoardActions(container, ctx, () => renderDriversView(container, ctx));
}
