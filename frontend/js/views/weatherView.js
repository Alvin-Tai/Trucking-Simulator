/**
 * V6.1.4 Interactive 10-Region California Weather Map & Selected Forecast Card
 * - Click any region polygon or temp chip to view its 3-day forecast card below
 * - High-contrast polygon shading (snow = ice blue, blizzard = indigo, fog = slate)
 * - Clean UI: zero speed-multiplier clutter
 */

import { getAllRegionsWeather, getWeatherForecast } from '../services/weatherService.js';

let wxMap = null;
let wxLayer = null;
let wxResizeObs = null;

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

export function refreshWeatherMapSize() {
  if (!wxMap) return;
  try {
    wxMap.invalidateSize(true);
  } catch {}
}

function renderSelectedCard(container, cur, rf) {
  const cardHost = container.querySelector('#wxSelectedCard');
  if (!cardHost || !rf) return;
  const daysHtml = rf.days.map((d) => `
    <div class="wx-day-row wx-day-row-clean${d.hasWarning ? ' wx-day-warn' : ''}">
      <div class="wx-day-label">${escapeHtml(d.label)}</div>
      <div class="wx-day-cond">${escapeHtml(d.icon)} ${escapeHtml(d.weatherLabel)}</div>
      <div class="wx-day-temp">${d.lowF}°F – ${d.highF}°F</div>
    </div>
  `).join('');

  cardHost.innerHTML = `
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
}

function renderWeatherMap(container, current, forecast, ctx) {
  const el = container.querySelector('#wxDedicatedMap');
  if (!el) return;
  if (!window.L) {
    el.innerHTML = '<div class="muted" style="padding:24px;text-align:center;">Map tiles load when online.</div>';
    return;
  }

  if (wxMap && wxMap.getContainer() !== el) {
    wxMap.remove();
    wxMap = null;
    wxLayer = null;
  }

  if (!wxMap) {
    wxMap = window.L.map(el, { zoomControl: true, scrollWheelZoom: true, minZoom: 5, maxZoom: 12 }).setView([37.1, -119.5], 6);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 12,
      attribution: '&copy; OpenStreetMap',
    }).addTo(wxMap);
    wxLayer = window.L.layerGroup().addTo(wxMap);
  }

  const drawZones = () => {
    wxLayer.clearLayers();
    const selId = ctx._selectedWeatherRegion;
    for (const r of current) {
      const isSelected = r.regionId === selId;
      const color = r.overlayColor || '#22c55e';
      const fillOpacity = r.severity === 'severe'
        ? 0.42
        : (r.severity === 'high' ? 0.34 : (r.overlayColor ? 0.24 : 0.14));

      const poly = window.L.polygon(r.polygon, {
        color: isSelected ? '#f8fafc' : color,
        weight: isSelected ? 3 : 1.5,
        opacity: isSelected ? 0.95 : 0.78,
        fillColor: color,
        fillOpacity,
        lineJoin: 'round',
      }).addTo(wxLayer);

      const onPick = () => {
        ctx._selectedWeatherRegion = r.regionId;
        const rf = forecast.find((f) => f.regionId === r.regionId);
        renderSelectedCard(container, r, rf);
        drawZones();
      };
      poly.on('click', onPick);

      const icon = window.L.divIcon({
        className: 'wx-map-chip-wrap',
        html: `<div class="wx-map-chip${isSelected ? ' wx-map-chip-selected' : ''}">${escapeHtml(r.icon)} <span>${r.tempF}°F</span></div>`,
        iconSize: [68, 22],
        iconAnchor: [34, 11],
      });
      const marker = window.L.marker(r.center, { icon, interactive: true }).addTo(wxLayer);
      marker.on('click', onPick);
    }
  };

  drawZones();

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
  const simMin = Number(ctx?.state?.sim_clock?.sim_time_min ?? ctx?.state?.sim_time_min ?? 0);
  const current = getAllRegionsWeather(simMin);
  const forecast = getWeatherForecast(simMin, 3);
  const warnings = current.filter((r) => r.severity === 'severe' || r.severity === 'high');

  if (!ctx._selectedWeatherRegion) {
    ctx._selectedWeatherRegion = warnings[0]?.regionId || 'bay_area';
  }
  const selCur = current.find((c) => c.regionId === ctx._selectedWeatherRegion) || current[0];
  const selRf = forecast.find((f) => f.regionId === ctx._selectedWeatherRegion) || forecast[0];

  const warningHtml = warnings.length > 0
    ? `
      <div class="wx-warning-banner">
        <strong>⚠ Active Weather Alerts:</strong>
        ${warnings.map((w) => `${escapeHtml(w.icon)} ${escapeHtml(w.regionName)} — ${escapeHtml(w.label)}${w.closesRoad ? ' (Possible Closures)' : ''}`).join(' &nbsp;|&nbsp; ')}
      </div>
    `
    : '';

  container.innerHTML = `
    <div style="margin-bottom:12px;">
      <h2 style="margin:0;">California Weather &amp; 3-Day Forecast</h2>
      <p class="muted" style="margin:4px 0 0;">Click any region on the map to view its 3-day forecast.</p>
    </div>
    ${warningHtml}
    <section class="panel" style="padding:10px;margin-bottom:14px;">
      <div id="wxDedicatedMap" class="wx-dedicated-map" style="height:440px;"></div>
    </section>
    <div id="wxSelectedCard"></div>
  `;

  renderSelectedCard(container, selCur, selRf);
  renderWeatherMap(container, current, forecast, ctx);
}
