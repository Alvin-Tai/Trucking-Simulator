/**
 * V6.0.1 Simplified Holiday & Seasonal Calendar View
 * - Sunday-first U.S. calendar layout (Sun–Sat)
 * - Browsing window limited to current year + next year
 * - Back-to-School stays hidden (background seasonal mechanic)
 * - Distinct badges: Holiday (amber), Event (indigo, e.g. Super Bowl), Observance (cyan, e.g. NTDAW)
 * - Zero multiplier clutter; shows a one-sentence description of the selected holiday/event
 * - Keeps In-Season Produce list for the viewed month
 */

import { calendarFromAbsDay } from '../services/clockService.js';
import { getSeasonForMonth } from '../services/seasonService.js';
import { getHolidaysForYear, getHolidaysOnDate } from '../services/holidayService.js';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const DAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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

function badgeClassFor(h) {
  if (h.eventType === 'event') return 'cal-badge cal-badge-event';
  if (h.eventType === 'observance' || h.isNtdaw) return 'cal-badge cal-badge-ntdaw';
  return 'cal-badge';
}

function typeLabelFor(h) {
  if (h.eventType === 'event') return 'Event';
  if (h.eventType === 'observance' || h.isNtdaw) return 'Observance';
  return 'Holiday';
}

export function renderCalendarView(container, ctx) {
  if (!container) return;
  const simMin = Number(ctx?.state?.sim_clock?.sim_time_min ?? ctx?.state?.sim_time_min ?? 0);
  const todayAbs = Math.max(0, Math.floor(simMin / 1440));
  const todayCal = calendarFromAbsDay(todayAbs);

  const minYear = todayCal.yearIdx;
  const maxYear = todayCal.yearIdx + 1;

  if (!ctx._calendarCursor) {
    ctx._calendarCursor = { yearIdx: todayCal.yearIdx, monthIdx: todayCal.monthIdx };
  }
  if (ctx._calendarCursor.yearIdx < minYear) {
    ctx._calendarCursor = { yearIdx: minYear, monthIdx: 0 };
  } else if (ctx._calendarCursor.yearIdx > maxYear) {
    ctx._calendarCursor = { yearIdx: maxYear, monthIdx: 11 };
  }

  if (!ctx._calendarSelectedDay) {
    ctx._calendarSelectedDay = {
      yearIdx: todayCal.yearIdx,
      monthIdx: todayCal.monthIdx,
      dayOfMonth: todayCal.dayOfMonth,
    };
  }

  const { yearIdx, monthIdx } = ctx._calendarCursor;
  const season = getSeasonForMonth(monthIdx);
  const monthNumber = monthIdx + 1;
  const daysInMonth = MONTH_DAYS[monthIdx];

  // clockService weekday: 0=Mon..6=Sun -> Sunday-first column: (w + 1) % 7
  const firstAbsDay = yearIdx * 365 + monthStartDoy(monthIdx);
  const firstCol = (((firstAbsDay % 7) + 7) % 7 + 1) % 7;

  const atStart = yearIdx === minYear && monthIdx === 0;
  const atEnd = yearIdx === maxYear && monthIdx === 11;

  const visibleHolidays = getHolidaysForYear(yearIdx).filter((h) => !h.calendarHidden);

  const seasonalProduce = (ctx?.commodities || []).filter(
    (c) => c.season_type && Array.isArray(c.active_months) && c.active_months.includes(monthNumber)
  );

  const dayHolidays = new Map();
  for (let d = 1; d <= daysInMonth; d++) {
    const doy = monthStartDoy(monthIdx) + (d - 1);
    const matches = visibleHolidays.filter((h) => doy >= h.startDoy && doy <= h.endDoy);
    if (matches.length > 0) dayHolidays.set(d, matches);
  }

  const sel = ctx._calendarSelectedDay;
  const selInfo = getHolidaysOnDate(sel.yearIdx, sel.monthIdx, sel.dayOfMonth);
  const selVisible = (selInfo.active || []).filter((h) => !h.calendarHidden);
  const selSeason = getSeasonForMonth(sel.monthIdx);

  const cells = [];
  for (let i = 0; i < firstCol; i++) {
    cells.push('<div class="cal-cell cal-empty"></div>');
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday = yearIdx === todayCal.yearIdx && monthIdx === todayCal.monthIdx && d === todayCal.dayOfMonth;
    const isSelected = yearIdx === sel.yearIdx && monthIdx === sel.monthIdx && d === sel.dayOfMonth;
    const hs = dayHolidays.get(d) || [];
    const hasNtdaw = hs.some((h) => h.isNtdaw);
    const badges = hs
      .slice(0, 2)
      .map(
        (h) =>
          `<span class="${badgeClassFor(h)}" title="${escapeHtml(h.name)}">${escapeHtml(h.icon)} ${escapeHtml(h.name)}</span>`
      )
      .join('');
    cells.push(`
      <button type="button" class="cal-cell cal-day${isToday ? ' cal-today' : ''}${isSelected ? ' cal-selected' : ''}${hasNtdaw ? ' cal-ntdaw-day' : ''}" data-cal-day="${d}">
        <span class="cal-day-num">${d}</span>
        <div class="cal-badges">${badges}</div>
      </button>
    `);
  }

  const selDetailHtml =
    selVisible.length > 0
      ? selVisible
          .map(
            (h) => `
          <div class="cal-detail-card">
            <div class="cal-detail-title">
              <span class="${badgeClassFor(h)}">${escapeHtml(h.icon)} ${escapeHtml(h.name)}</span>
              <span class="cal-type-pill">${typeLabelFor(h)}</span>
            </div>
            ${h.description ? `<p class="cal-detail-desc">${escapeHtml(h.description)}</p>` : ''}
          </div>
        `
          )
          .join('')
      : '<div class="muted">No holiday on this day.</div>';

  const produceHtml =
    seasonalProduce.length > 0
      ? seasonalProduce
          .map((c) => {
            const isPeak = Array.isArray(c.peak_months) && c.peak_months.includes(monthNumber);
            return `<span class="cal-produce-chip${isPeak ? ' peak' : ''}">${escapeHtml(c.name)}${isPeak ? ' · Peak' : ''}</span>`;
          })
          .join('')
      : '<span class="muted">Standard year-round freight only.</span>';

  container.innerHTML = `
    <section class="panel">
      <div class="cal-header">
        <div>
          <h2 style="margin:0;">${MONTH_NAMES[monthIdx]} · Year ${yearIdx + 1}</h2>
          <div class="muted" style="margin-top:4px;">
            <span class="season-badge season-${season.id}">${season.icon} ${season.name}</span> · ${escapeHtml(season.marketNote)}
          </div>
        </div>
        <div class="cal-nav">
          <button type="button" class="btn btn-secondary" id="calPrevBtn"${atStart ? ' disabled' : ''}>&larr; Prev</button>
          <button type="button" class="btn btn-secondary" id="calTodayBtn">Today</button>
          <button type="button" class="btn btn-secondary" id="calNextBtn"${atEnd ? ' disabled' : ''}>Next &rarr;</button>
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
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
          <h3 style="margin:0;">${MONTH_NAMES[sel.monthIdx]} ${sel.dayOfMonth} · Year ${sel.yearIdx + 1}</h3>
          <span class="season-badge season-${selSeason.id}">${selSeason.icon} ${selSeason.name}</span>
        </div>
        ${selDetailHtml}
      </section>

      <section class="panel">
        <h3 style="margin-top:0;">In-Season Produce (${MONTH_NAMES[monthIdx]})</h3>
        <div class="cal-produce-list">${produceHtml}</div>
      </section>
    </div>
  `;

  container.querySelector('#calPrevBtn')?.addEventListener('click', () => {
    if (atStart) return;
    let y = yearIdx;
    let m = monthIdx - 1;
    if (m < 0) {
      y -= 1;
      m = 11;
    }
    ctx._calendarCursor = { yearIdx: y, monthIdx: m };
    renderCalendarView(container, ctx);
  });

  container.querySelector('#calNextBtn')?.addEventListener('click', () => {
    if (atEnd) return;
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
    ctx._calendarSelectedDay = {
      yearIdx: todayCal.yearIdx,
      monthIdx: todayCal.monthIdx,
      dayOfMonth: todayCal.dayOfMonth,
    };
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
