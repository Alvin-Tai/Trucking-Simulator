/**
 * V6.0.0 Holiday & Seasonal Freight Calendar View
 * Displays the 365-day cycling calendar, seasons, monthly rate multipliers,
 * holidays (including Lunar New Year, Easter & NTDAW), and active seasonal produce.
 */

import { calendarFromAbsDay } from '../services/clockService.js';
import { getSeasonForMonth } from '../services/seasonService.js';
import { getHolidaysForYear, getHolidaysOnDate } from '../services/holidayService.js';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const DAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function monthStartDoy(monthIdx) {
  let sum = 0;
  for (let i = 0; i < monthIdx; i++) sum += MONTH_DAYS[i];
  return sum;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderCalendarView(container, ctx) {
  if (!container) return;
  const simMin = Number(ctx?.state?.sim_time_min ?? 0);
  const todayAbs = Math.max(0, Math.floor(simMin / 1440));
  const todayCal = calendarFromAbsDay(todayAbs);

  if (!ctx._calendarCursor) {
    ctx._calendarCursor = { yearIdx: todayCal.yearIdx, monthIdx: todayCal.monthIdx };
  }
  if (!ctx._calendarSelectedDay) {
    ctx._calendarSelectedDay = { yearIdx: todayCal.yearIdx, monthIdx: todayCal.monthIdx, dayOfMonth: todayCal.dayOfMonth };
  }

  const { yearIdx, monthIdx } = ctx._calendarCursor;
  const season = getSeasonForMonth(monthIdx);
  const monthNumber = monthIdx + 1;
  const daysInMonth = MONTH_DAYS[monthIdx];
  const firstAbsDay = yearIdx * 365 + monthStartDoy(monthIdx);
  const firstWeekday = ((firstAbsDay % 7) + 7) % 7; // 0=Mon..6=Sun

  const holidays = getHolidaysForYear(yearIdx);
  const commoditiesById = new Map((ctx?.commodities || []).map((c) => [c.id, c]));

  // Active seasonal produce for the viewed month
  const seasonalProduce = (ctx?.commodities || []).filter((c) =>
    c.season_type && Array.isArray(c.active_months) && c.active_months.includes(monthNumber)
  );

  // Build map of dayOfMonth -> holidays starting/active on that day
  const dayHolidays = new Map();
  for (let d = 1; d <= daysInMonth; d++) {
    const doy = monthStartDoy(monthIdx) + (d - 1);
    const matches = holidays.filter((h) => doy >= h.startDoy && doy <= h.endDoy);
    if (matches.length > 0) dayHolidays.set(d, matches);
  }

  const sel = ctx._calendarSelectedDay;
  const selInfo = getHolidaysOnDate(sel.yearIdx, sel.monthIdx, sel.dayOfMonth);
  const selSeason = getSeasonForMonth(sel.monthIdx);

  const cells = [];
  for (let i = 0; i < firstWeekday; i++) {
    cells.push('<div class="cal-cell cal-empty"></div>');
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday = yearIdx === todayCal.yearIdx && monthIdx === todayCal.monthIdx && d === todayCal.dayOfMonth;
    const isSelected = yearIdx === sel.yearIdx && monthIdx === sel.monthIdx && d === sel.dayOfMonth;
    const hs = dayHolidays.get(d) || [];
    const hasNtdaw = hs.some((h) => h.isNtdaw);
    const badges = hs.slice(0, 2).map((h) =>
      `<span class="cal-badge ${h.isNtdaw ? 'cal-badge-ntdaw' : ''}" title="${escapeHtml(h.name)}">${escapeHtml(h.icon)} ${escapeHtml(h.shortName || h.name.split(' ')[0])}</span>`
    ).join('');
    cells.push(`
      <button type="button" class="cal-cell cal-day${isToday ? ' cal-today' : ''}${isSelected ? ' cal-selected' : ''}${hasNtdaw ? ' cal-ntdaw-day' : ''}" data-cal-day="${d}">
        <span class="cal-day-num">${d}</span>
        <div class="cal-badges">${badges}</div>
      </button>
    `);
  }

  const pct = Math.round((season.monthMultiplier - 1) * 100);
  const multLabel = pct >= 0 ? `+${pct}%` : `${pct}%`;

  const selHolidayHtml = selInfo.active.length > 0
    ? selInfo.active.map((h) => {
        const onlyNames = (h.holidayOnlyIds || []).map((id) => commoditiesById.get(id)?.name || id);
        const surgeNames = (h.surgeIds || []).map((id) => commoditiesById.get(id)?.name || id);
        return `
          <div class="cal-detail-card">
            <div class="cal-detail-title">${escapeHtml(h.icon)} ${escapeHtml(h.name)}</div>
            <div class="muted">${escapeHtml(h.note || '')}</div>
            ${onlyNames.length ? `<div class="cal-detail-row"><strong>Holiday-only:</strong> ${onlyNames.map(escapeHtml).join(', ')}</div>` : ''}
            ${surgeNames.length ? `<div class="cal-detail-row"><strong>Surge (3x):</strong> ${surgeNames.map(escapeHtml).join(', ')}</div>` : ''}
          </div>
        `;
      }).join('')
    : (selInfo.pre.length > 0
        ? `<div class="muted">Pre-holiday window active: ${selInfo.pre.map((h) => `${escapeHtml(h.icon)} ${escapeHtml(h.name)}`).join(' · ')}</div>`
        : '<div class="muted">No holiday event on this day.</div>');

  const produceHtml = seasonalProduce.length > 0
    ? seasonalProduce.map((c) => {
        const isPeak = Array.isArray(c.peak_months) && c.peak_months.includes(monthNumber);
        return `<span class="cal-produce-chip${isPeak ? ' peak' : ''}">${escapeHtml(c.name)}${isPeak ? ' · Peak' : ''}</span>`;
      }).join('')
    : '<span class="muted">Standard year-round freight only.</span>';

  container.innerHTML = `
    <section class="panel">
      <div class="cal-header">
        <div>
          <h2 style="margin:0;">${MONTH_NAMES[monthIdx]} · Year ${yearIdx + 1}</h2>
          <div class="muted" style="margin-top:4px;">
            <span class="season-badge season-${season.id}">${season.icon} ${season.name}</span>
            Market baseline: <strong>${season.monthMultiplier.toFixed(2)}x (${multLabel})</strong> · ${escapeHtml(season.marketNote)}
          </div>
        </div>
        <div class="cal-nav">
          <button type="button" class="btn btn-secondary" id="calPrevBtn">&larr; Prev</button>
          <button type="button" class="btn btn-secondary" id="calTodayBtn">Today</button>
          <button type="button" class="btn btn-secondary" id="calNextBtn">Next &rarr;</button>
        </div>
      </div>

      <div class="cal-grid-headers">
        ${DAY_HEADERS.map((h) => `<div>${h}</div>`).join('')}
      </div>
      <div class="cal-grid">
        ${cells.join('')}
      </div>
    </section>

    <div class="cal-bottom-grid">
      <section class="panel">
        <h3 style="margin-top:0;">${MONTH_NAMES[sel.monthIdx]} ${sel.dayOfMonth} · Year ${sel.yearIdx + 1}</h3>
        <div class="cal-detail-row">
          <span class="season-badge season-${selSeason.id}">${selSeason.icon} ${selSeason.name}</span>
          Rate mult: <strong>${selInfo.rateMult.toFixed(2)}x</strong> ·
          Traffic mult: <strong>${selInfo.trafficMult.toFixed(2)}x</strong>
          ${selInfo.postLnyLull ? ' · <span class="cal-badge">Post-LNY Lull</span>' : ''}
        </div>
        <div style="margin-top:10px;">${selHolidayHtml}</div>
      </section>

      <section class="panel">
        <h3 style="margin-top:0;">In-Season Produce (${MONTH_NAMES[monthIdx]})</h3>
        <div class="cal-produce-list">${produceHtml}</div>
      </section>
    </div>
  `;

  container.querySelector('#calPrevBtn')?.addEventListener('click', () => {
    let y = yearIdx;
    let m = monthIdx - 1;
    if (m < 0) {
      if (y > 0) {
        y -= 1;
        m = 11;
      } else {
        m = 0;
      }
    }
    ctx._calendarCursor = { yearIdx: y, monthIdx: m };
    renderCalendarView(container, ctx);
  });

  container.querySelector('#calNextBtn')?.addEventListener('click', () => {
    let y = yearIdx;
    let m = monthIdx + 1;
    if (m > 11) {
      y += 1;
      m = 0;
    }
    ctx._calendarCursor = { yearIdx: y, monthIdx: m };
    renderCalendarView(container, ctx);
  });

  container.querySelector('#calTodayBtn')?.addEventListener('click', () => {
    ctx._calendarCursor = { yearIdx: todayCal.yearIdx, monthIdx: todayCal.monthIdx };
    ctx._calendarSelectedDay = { yearIdx: todayCal.yearIdx, monthIdx: todayCal.monthIdx, dayOfMonth: todayCal.dayOfMonth };
    renderCalendarView(container, ctx);
  });

  container.querySelectorAll('[data-cal-day]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const d = Number(btn.getAttribute('data-cal-day'));
      ctx._calendarSelectedDay = { yearIdx, monthIdx, dayOfMonth: d };
      renderCalendarView(container, ctx);
    });
  });
}
