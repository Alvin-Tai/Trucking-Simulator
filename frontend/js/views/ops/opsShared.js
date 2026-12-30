import { formatMinutes, buildTractorTerminalStops } from '../../services/engineService.js';
import { formatSimClock } from '../../services/clockService.js';

let opsMode = 'freight'; // 'freight' | 'reposition' | 'active'
let repoLegs = []; // [{ tractor_unit_id, trailer_unit_id, destination_terminal }]

export function getOpsMode() {
  return opsMode;
}

export function setOpsMode(mode) {
  opsMode = mode;
}

export function getRepoLegs() {
  return repoLegs;
}

export function resetRepoLegs() {
  repoLegs = [];
}

export function ensureRepoLegsInitialized(ctx) {
  if (repoLegs.length === 0) {
    const firstTrk = ctx.repo.state.equipment_units.find((u) => u.category === 'tractor' && u.status === 'Available');
    const altTerm = ctx.terminals.find((t) => t.code !== firstTrk?.current_terminal)?.code || ctx.terminals[0]?.code || 'SD';
    repoLegs.push({ tractor_unit_id: firstTrk?.id || '', trailer_unit_id: '', destination_terminal: altTerm });
  }
  return repoLegs;
}

export function formatUsd(val) {
  const num = Number(val) || 0;
  return num < 0 ? `-$${Math.abs(num).toFixed(2)}` : `$${num.toFixed(2)}`;
}

export function buildStopScheduleRows(tractorSchedules, baseMin = null) {
  const fmtTime = (relMin) => baseMin != null ? formatSimClock(baseMin + Number(relMin)) : formatMinutes(relMin);
  const rows = [];
  for (const ts of tractorSchedules || []) {
    const stops = buildTractorTerminalStops(ts);
    stops.forEach((st, idx) => {
      const isFirst = idx === 0;
      const roleBadge = st.role === 'Pre-Trip'
        ? '<span class="badge badge-warn">Pre-Trip</span>'
        : st.role === 'Post-Trip'
          ? '<span class="badge badge-warn">Post-Trip</span>'
        : st.role === 'Origin'
          ? '<span class="badge badge-info">Origin</span>'
          : st.role === 'Intermediate'
            ? '<span class="badge badge-warn">Stop</span>'
            : '<span class="badge badge-ok">Destination</span>';
      rows.push(`
        <tr>
          <td>${isFirst ? `<strong>${st.tractor_unit_number}</strong>` : '<span class="muted">↳</span>'}</td>
          <td><strong>${st.terminal}</strong></td>
          <td>${roleBadge}</td>
          <td>${fmtTime(st.start_min)} → ${fmtTime(st.end_min)}</td>
          <td>${formatMinutes(st.wait_min)}</td>
          <td class="muted">${st.breakdown}</td>
        </tr>`);
    });
  }
  return rows.join('') || '<tr><td colspan="6" class="muted">No terminal stops.</td></tr>';
}

