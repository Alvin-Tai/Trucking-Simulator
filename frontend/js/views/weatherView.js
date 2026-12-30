/**
 * V6.1.1 Dedicated California Weather Map & 3-Day Forecast View
 * - Dedicated Leaflet weather map showing all 5 climate regions, current icons & °F temps
 * - Clean UI: zero speed-multiplier clutter
 * - Graceful fallback message when offline / Leaflet unavailable
 */

import { getAllRegionsWeather, getWeatherForecast } from '../services/weatherService.js';

let wxMap = null;
let wxLayer = null;
let wxResizeObs = null;

// Slight visual offset at overview zoom so adjacent region chips never overlap
export function refreshWeatherMapSize() {
  if (!wxMap) return;
  try {
    wxMap.invalidateSize(true);
  } catch {}
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function severityPill(severity) {
  if (severity === 'severe') return '<span class="wx-pill wx-severe">⚠ Severe Warning</span>';
  if (severity === 'high') return '<span class="wx-pill wx-high">Advisory</span>';
  if (severity === 'moderate') return '<span class="wx-pill wx-mod">Moderate</span>';
  if (severity === 'mild') return '<span class="wx-pill wx-mild">Mild</span>';
  return '<span class="wx-pill wx-clear">Clear</span>';
}

function renderWeatherMap(container, current) {
  const el = container.querySelector('#wxDedicatedMap');
  if (!el) return;
  if (!window.L) {
    el.innerHTML = '<div class="muted" style="padding:24px;text-align:center;">Map tiles load when online. Regional forecasts remain active below.</div>';
    return;
  }

  // Re-initialize cleanly if DOM container was replaced
  if (wxMap && wxMap.getContainer() !== el) {
    wxMap.remove();
    wxMap = null;
    wxLayer = null;
  }

  if (!wxMap) {
    wxMap = window.L.map(el, { zoomControl: true, scrollWheelZoom: true, minZoom: 5, maxZoom: 12 }).setView([36.85, -119.5], 6);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 12,
      attribution: '&copy; OpenStreetMap',
    }).addTo(wxMap);
    wxLayer = window.L.layerGroup().addTo(wxMap);
  }

  wxLayer.clearLayers();
  for (const r of current) {
    const color = r.overlayColor || '#22c55e';
    const fillOpacity = r.severity === 'severe' ? 0.30 : (r.severity === 'high' ? 0.24 : (r.overlayColor ? 0.16 : 0.08));
    window.L.polygon(r.polygon, {
      color,
      weight: 1.5,
      opacity: 0.72,
      fillColor: color,
      fillOpacity,
      lineJoin: 'round',
    })
      .addTo(wxLayer)
      .bindPopup(
        `<strong>${escapeHtml(r.regionName)}</strong><br/>${escapeHtml(r.icon)} ${escapeHtml(r.label)} · ${r.tempF}°F<br/><span style="color:#64748b;font-size:11px;">${escapeHtml(r.corridors)}</span>`
      );

    const markerHtml = `<div class="wx-map-chip">${escapeHtml(r.icon)} <span>${r.tempF}°F</span></div>`;
    const icon = window.L.divIcon({
      className: 'wx-map-chip-wrap',
      html: markerHtml,
      iconSize: [74, 24],
      iconAnchor: [37, 12],
    });
    window.L.marker(r.center, { icon, interactive: true })
      .addTo(wxLayer)
      .bindPopup(
        `<strong>${escapeHtml(r.regionName)}</strong><br/>${escapeHtml(r.icon)} ${escapeHtml(r.label)} · ${r.tempF}°F<br/><span style="color:#64748b;font-size:11px;">${escapeHtml(r.corridors)}</span>`
      );
  }

  // Observe visibility/size changes so tiles always fill when switching to the Weather tab
  if (wxResizeObs) {
    try { wxResizeObs.disconnect(); } catch {}
    wxResizeObs = null;
  }
  if (typeof ResizeObserver !== 'undefined') {
    wxResizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          refreshWeatherMapSize();
        }
      }
    });
    wxResizeObs.observe(el);
  }
  setTimeout(() => refreshWeatherMapSize(), 80);
}

export function renderWeatherView(container, ctx) {
  if (!container) return;
  const simMin = Number(ctx?.state?.sim_time_min ?? 0);
  const current = getAllRegionsWeather(simMin);
  const forecast = getWeatherForecast(simMin, 3);
  const warnings = current.filter((r) => r.severity === 'severe' || r.severity === 'high');

  const warningHtml = warnings.length > 0
    ? `
      <div class="wx-warning-banner">
        <strong>⚠ Active Weather Alerts:</strong>
        ${warnings.map((w) => `${escapeHtml(w.icon)} ${escapeHtml(w.regionName)} — ${escapeHtml(w.label)}${w.closesRoad ? ' (Possible Closures)' : ''}`).join(' &nbsp;|&nbsp; ')}
      </div>
    `
    : '';

  const cardsHtml = forecast.map((rf) => {
    const cur = current.find((c) => c.regionId === rf.regionId);
    const daysHtml = rf.days.map((d) => `
      <div class="wx-day-row wx-day-row-clean${d.hasWarning ? ' wx-day-warn' : ''}">
        <div class="wx-day-label">${escapeHtml(d.label)}</div>
        <div class="wx-day-cond">${escapeHtml(d.icon)} ${escapeHtml(d.weatherLabel)}</div>
        <div class="wx-day-temp">${d.lowF}°F – ${d.highF}°F</div>
      </div>
    `).join('');

    return `
      <section class="panel wx-card">
        <div class="wx-card-head">
          <div>
            <h3 style="margin:0;">${escapeHtml(rf.regionName)}</h3>
            <div class="muted" style="font-size:12px;margin-top:2px;">${escapeHtml(rf.corridors)}</div>
          </div>
          <div style="text-align:right;">
            <div class="wx-now-temp">${cur ? `${escapeHtml(cur.icon)} ${cur.tempF}°F` : '—'}</div>
            ${cur ? severityPill(cur.severity) : ''}
          </div>
        </div>
        <div class="wx-now-sub">Now: <strong>${cur ? escapeHtml(cur.label) : 'Clear'}</strong></div>
        <div class="wx-days-list">${daysHtml}</div>
      </section>
    `;
  }).join('');

  container.innerHTML = `
    <div style="margin-bottom:12px;">
      <h2 style="margin:0;">California Weather &amp; 3-Day Forecast</h2>
      <p class="muted" style="margin:4px 0 0;">Live regional conditions across California corridors.</p>
    </div>
    ${warningHtml}
    <section class="panel" style="padding:10px;margin-bottom:14px;">
      <div id="wxDedicatedMap" class="wx-dedicated-map"></div>
    </section>
    <div class="wx-grid">${cardsHtml}</div>
  `;

  renderWeatherMap(container, current);
}
