/**
 * V7.0.2 Top-Level "Drivers" Tab (10th module, placed next to Dealer)
 * Hosts the 30-minute refreshing Hire Drivers board (5-8 fluctuating candidates, no employee codes yet).
 */
import { buildDriverBoardCardHtml, bindDriverBoardActions } from './ops/opsDriverBoardPanel.js';

export function renderDriversView(container, ctx) {
  container.innerHTML = `
    <div class="card" style="margin-bottom:14px;">
      <h2 style="margin:0;">Driver Recruiting</h2>
      <p class="muted" style="margin:4px 0 0;">
        Recruit <strong>Local</strong> (Day Cab · slip-seat at home terminal · 150 air-mile short-haul exempt) and <strong>OTR</strong> (Sleeper · 1:1 fixed assignment) drivers. HOS is strictly enforced and bound to each driver.
      </p>
    </div>
    ${buildDriverBoardCardHtml(ctx)}
    <p class="muted" style="font-size:12px;margin:4px 2px;">
      Tip: Customize employee codes (e.g. <strong>DRV-01</strong>), view live HOS clocks, and manage OTR tractor assignments under <strong>Fleet → Drivers</strong>.
    </p>
  `;

  bindDriverBoardActions(container, ctx, () => renderDriversView(container, ctx));
}
