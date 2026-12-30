/**
 * V6.0.0 Holiday, Lunar New Year & NTDAW Calendar Service
 * Works on the game's cycling 365-day calendar (no real-year binding).
 * Floating/lunar holidays use deterministic per-yearIdx seeded picks so they
 * vary naturally each year cycle while staying 100% stable across reloads.
 */

import { calendarFromAbsDay } from './clockService.js';

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function monthStartDoy(monthIdx) {
  let sum = 0;
  for (let i = 0; i < monthIdx; i++) sum += MONTH_DAYS[i];
  return sum;
}

function doyFromMonthDay(monthIdx, day) {
  return monthStartDoy(monthIdx) + (day - 1);
}

// Deterministic 32-bit hash -> [0, 1)
function seededUnit(yearIdx, key) {
  let h = 2166136261 ^ (yearIdx * 374761393);
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

// 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun (matches clockService WEEKDAYS)
function weekdayOfAbsDay(absDay) {
  return ((Math.floor(absDay) % 7) + 7) % 7;
}

function nthWeekdayInMonth(yearIdx, monthIdx, targetWeekday, n) {
  const yearStart = yearIdx * 365;
  const startDoy = monthStartDoy(monthIdx);
  let count = 0;
  for (let d = 0; d < MONTH_DAYS[monthIdx]; d++) {
    if (weekdayOfAbsDay(yearStart + startDoy + d) === targetWeekday) {
      count++;
      if (count === n) return startDoy + d;
    }
  }
  return startDoy;
}

function lastWeekdayInMonth(yearIdx, monthIdx, targetWeekday) {
  const yearStart = yearIdx * 365;
  const startDoy = monthStartDoy(monthIdx);
  for (let d = MONTH_DAYS[monthIdx] - 1; d >= 0; d--) {
    if (weekdayOfAbsDay(yearStart + startDoy + d) === targetWeekday) {
      return startDoy + d;
    }
  }
  return startDoy;
}

const yearCache = new Map();

export function getHolidaysForYear(yearIdx) {
  const y = Math.max(0, Math.floor(Number(yearIdx) || 0));
  if (yearCache.has(y)) return yearCache.get(y);

  const yearStart = y * 365;

  // Deterministic random Lunar New Year: Jan 21 (doy 20) .. Feb 20 (doy 50)
  const lnyDoy = 20 + Math.floor(seededUnit(y, 'lunar_new_year') * 31);

  // Deterministic random Easter Sunday: Mar 22 (doy 80) .. Apr 25 (doy 114)
  const easterMin = doyFromMonthDay(2, 22);
  const easterMax = doyFromMonthDay(3, 25);
  const easterSundays = [];
  for (let doy = easterMin; doy <= easterMax; doy++) {
    if (weekdayOfAbsDay(yearStart + doy) === 6) easterSundays.push(doy);
  }
  const easterDoy = easterSundays[Math.floor(seededUnit(y, 'easter') * easterSundays.length)] ?? doyFromMonthDay(3, 5);

  // NTDAW: 2nd full Sun-Sat week of September (starts on 2nd Sunday of Sep)
  const ntdawStartDoy = nthWeekdayInMonth(y, 8, 6, 2);

  // Thanksgiving: 4th Thursday of November
  const thxDoy = nthWeekdayInMonth(y, 10, 3, 4);

  const list = [
    {
      id: 'new_years',
      eventType: 'holiday',
      description: 'Marks the first day of the Gregorian calendar year with celebrations and fresh beginnings.',
      name: "New Year's Day",
      icon: '🎉',
      startDoy: doyFromMonthDay(0, 1),
      endDoy: doyFromMonthDay(0, 1),
      preWindowDays: 14,
      rateMult: 1.10,
      trafficMult: 1.15,
      trafficDaysBefore: 1,
      trafficDaysAfter: 1,
      holidayOnlyIds: [],
      surgeIds: ['ambient_wine_cases_ltl', 'packaged_beer_dry', 'retail_apparel_ltl'],
      note: 'Holiday travel & beverage restocks; post-holiday lull follows.',
    },
    {
      id: 'mlk_day',
      eventType: 'holiday',
      description: 'Honors civil rights leader Dr. Martin Luther King Jr. and his legacy of equality and nonviolence.',
      name: 'MLK Jr. Day',
      icon: '🕊️',
      startDoy: nthWeekdayInMonth(y, 0, 0, 3),
      endDoy: nthWeekdayInMonth(y, 0, 0, 3),
      preWindowDays: 14,
      rateMult: 1.02,
      trafficMult: 1.12,
      trafficDaysBefore: 2,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['furniture_boxed_ltl'],
      note: '3-day weekend leisure traffic; slight retail restock bump.',
    },
    {
      id: 'lunar_new_year',
      eventType: 'holiday',
      description: 'Celebrates the arrival of the new year on the lunisolar calendar with family reunions, feasts, and red lanterns.',
      name: 'Lunar New Year',
      icon: '🧧',
      startDoy: lnyDoy,
      endDoy: lnyDoy,
      preWindowDays: 21,
      postLullDays: 14,
      rateMult: 1.15,
      trafficMult: 1.12,
      trafficDaysBefore: 2,
      trafficDaysAfter: 1,
      holidayOnlyIds: ['lny_gift_decor_ltl', 'lny_citrus_flowers_ltl'],
      surgeIds: ['imp_electronics_ltl', 'chilled_poultry_cases_ltl', 'chilled_navel_oranges_ftl'],
      note: 'Major LA/LB/OAK port pre-shutdown surge, followed by a 2-week import lull.',
    },
    {
      id: 'super_bowl',
      eventType: 'event',
      description: 'The annual NFL championship game and one of the biggest live sporting events in the United States.',
      name: 'Super Bowl Sunday',
      icon: '🏈',
      startDoy: nthWeekdayInMonth(y, 1, 6, 2),
      endDoy: nthWeekdayInMonth(y, 1, 6, 2),
      preWindowDays: 14,
      rateMult: 1.12,
      trafficMult: 0.90, // highways quieter during game window
      trafficDaysBefore: 0,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['frozen_chicken_wings', 'chilled_avocados_ltl', 'ambient_craft_beer_kegs_ltl', 'packaged_beer_dry', 'imp_electronics_ltl'],
      note: 'Strong reefer surge for wings, avocados & beer; quieter highways on game day.',
    },
    {
      id: 'valentines',
      eventType: 'holiday',
      description: 'An annual celebration of romance and affection, traditionally marked with flowers, chocolates, and cards.',
      name: "Valentine's Day",
      icon: '💐',
      startDoy: doyFromMonthDay(1, 14),
      endDoy: doyFromMonthDay(1, 14),
      preWindowDays: 14,
      rateMult: 1.18,
      trafficMult: 1.08,
      trafficDaysBefore: 1,
      trafficDaysAfter: 0,
      holidayOnlyIds: ['valentine_gift_sets_ltl'],
      surgeIds: ['chilled_cut_flowers_ltl', 'ambient_chocolate_ltl', 'ambient_wine_cases_ltl'],
      note: 'Peak reefer floral distribution out of LA/SF/OAK/SD.',
    },
    {
      id: 'presidents_day',
      eventType: 'holiday',
      description: 'A U.S. federal holiday honoring past presidents, originally established to celebrate George Washington\'s birthday.',
      name: "Presidents' Day",
      icon: '🇺🇸',
      startDoy: nthWeekdayInMonth(y, 1, 0, 3),
      endDoy: nthWeekdayInMonth(y, 1, 0, 3),
      preWindowDays: 14,
      rateMult: 1.03,
      trafficMult: 1.14,
      trafficDaysBefore: 2,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['furniture_boxed_ltl', 'imp_electronics_ltl'],
      note: 'Long-weekend mattress, furniture & appliance sales.',
    },
    {
      id: 'st_patricks',
      eventType: 'holiday',
      description: 'A cultural and religious celebration honoring Saint Patrick, the patron saint of Ireland.',
      name: "St. Patrick's Day",
      icon: '☘️',
      startDoy: doyFromMonthDay(2, 17),
      endDoy: doyFromMonthDay(2, 17),
      preWindowDays: 14,
      rateMult: 1.06,
      trafficMult: 1.06,
      trafficDaysBefore: 0,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['ambient_craft_beer_kegs_ltl', 'packaged_beer_dry'],
      note: 'Modest beverage & keg surge ahead of St. Patrick’s celebrations.',
    },
    {
      id: 'easter',
      eventType: 'holiday',
      description: 'A spring holiday celebrating renewal and the Christian observance of the resurrection.',
      name: 'Easter',
      icon: '🐣',
      startDoy: easterDoy,
      endDoy: easterDoy,
      preWindowDays: 14,
      rateMult: 1.12,
      trafficMult: 1.18,
      trafficDaysBefore: 2,
      trafficDaysAfter: 0,
      holidayOnlyIds: ['easter_candy_decor_ltl'],
      surgeIds: ['chilled_cut_flowers_ltl', 'chilled_shell_eggs_ltl', 'holiday_ham_reefer'],
      note: 'Spring candy, eggs, ham & fresh flowers surge before Easter Sunday.',
    },
    {
      id: 'cinco_de_mayo',
      eventType: 'holiday',
      description: 'Commemorates the Mexican army\'s 1862 victory at the Battle of Puebla, widely celebrated across California.',
      name: 'Cinco de Mayo',
      icon: '🥑',
      startDoy: doyFromMonthDay(4, 5),
      endDoy: doyFromMonthDay(4, 5),
      preWindowDays: 14,
      rateMult: 1.12,
      trafficMult: 1.10,
      trafficDaysBefore: 1,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['chilled_avocados_ltl', 'limes_cilantro_reefer', 'packaged_beer_dry'],
      note: 'Major SoCal & Central Valley produce and beverage surge.',
    },
    {
      id: 'mothers_day',
      eventType: 'holiday',
      description: 'A day dedicated to honoring mothers, motherhood, and the influence of mothers in society.',
      name: "Mother's Day",
      icon: '🌷',
      startDoy: nthWeekdayInMonth(y, 4, 6, 2),
      endDoy: nthWeekdayInMonth(y, 4, 6, 2),
      preWindowDays: 14,
      rateMult: 1.16,
      trafficMult: 1.10,
      trafficDaysBefore: 1,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['chilled_cut_flowers_ltl', 'retail_apparel_ltl', 'ambient_chocolate_ltl'],
      note: '#2 floral reefer peak of the year out of coastal CA hubs.',
    },
    {
      id: 'memorial_day',
      eventType: 'holiday',
      description: 'A U.S. federal holiday remembering military personnel who died in service to the nation.',
      name: 'Memorial Day',
      icon: '🎖️',
      startDoy: lastWeekdayInMonth(y, 4, 0),
      endDoy: lastWeekdayInMonth(y, 4, 0),
      preWindowDays: 14,
      rateMult: 1.14,
      trafficMult: 1.32,
      trafficDaysBefore: 3,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['bbq_meats_reefer', 'packaged_ice_reefer', 'packaged_beer_dry', 'furniture_boxed_ltl'],
      note: 'Start of summer driving season; heavy I-5/I-15/I-80/US-101 congestion.',
    },
    {
      id: 'fathers_day',
      eventType: 'holiday',
      description: 'A day celebrating fathers and recognizing their contributions to families and communities.',
      name: "Father's Day",
      icon: '🧰',
      startDoy: nthWeekdayInMonth(y, 5, 6, 3),
      endDoy: nthWeekdayInMonth(y, 5, 6, 3),
      preWindowDays: 14,
      rateMult: 1.08,
      trafficMult: 1.08,
      trafficDaysBefore: 1,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['furniture_boxed_ltl', 'bbq_meats_reefer', 'ambient_craft_beer_kegs_ltl'],
      note: 'Steady bump in tools, grills & craft beverages.',
    },
    {
      id: 'independence_day',
      eventType: 'holiday',
      description: 'Celebrates the adoption of the Declaration of Independence on July 4, 1776.',
      name: 'Independence Day',
      icon: '🎇',
      startDoy: doyFromMonthDay(6, 4),
      endDoy: doyFromMonthDay(6, 4),
      preWindowDays: 14,
      rateMult: 1.18,
      trafficMult: 1.38,
      trafficDaysBefore: 2,
      trafficDaysAfter: 1,
      holidayOnlyIds: ['patriotic_party_decor_ltl'],
      surgeIds: ['bbq_meats_reefer', 'packaged_ice_reefer', 'watermelon_reefer', 'packaged_beer_dry'],
      note: 'Peak summer demand & congestion across California (fireworks deferred to Hazmat).',
    },
    {
      id: 'back_to_school',
      calendarHidden: true,
      eventType: 'seasonal',
      name: 'Back-to-School Season',
      icon: '🎒',
      startDoy: doyFromMonthDay(7, 1),
      endDoy: doyFromMonthDay(7, 20),
      preWindowDays: 14,
      rateMult: 1.08,
      trafficMult: 1.08,
      trafficDaysBefore: 0,
      trafficDaysAfter: 0,
      holidayOnlyIds: ['school_supplies_dry'],
      surgeIds: ['furniture_boxed_ltl', 'imp_electronics_ltl'],
      note: 'Sustained dry-van restock for backpacks, stationery & dorm goods.',
    },
    {
      id: 'labor_day',
      eventType: 'holiday',
      description: 'A U.S. federal holiday honoring the achievements and contributions of American workers.',
      name: 'Labor Day',
      icon: '🛠️',
      startDoy: nthWeekdayInMonth(y, 8, 0, 1),
      endDoy: nthWeekdayInMonth(y, 8, 0, 1),
      preWindowDays: 14,
      rateMult: 1.13,
      trafficMult: 1.32,
      trafficDaysBefore: 3,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['bbq_meats_reefer', 'packaged_beer_dry', 'furniture_boxed_ltl'],
      note: 'End-of-summer travel spike and fall retail transition.',
    },
    {
      id: 'ntdaw',
      eventType: 'observance',
      description: 'A nationwide week thanking professional truck drivers for keeping communities and supply chains moving.',
      name: 'National Truck Driver Appreciation Week',
      shortName: 'NTDAW',
      icon: '🚛',
      isNtdaw: true,
      startDoy: ntdawStartDoy,
      endDoy: Math.min(364, ntdawStartDoy + 6),
      preWindowDays: 0,
      rateMult: 1.00,
      trafficMult: 1.00,
      trafficDaysBefore: 0,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: [],
      note: 'Happy National Truck Driver Appreciation Week!',
    },
    {
      id: 'halloween',
      eventType: 'holiday',
      description: 'An autumn observance known for costumes, jack-o\'-lanterns, and trick-or-treating.',
      name: 'Halloween',
      icon: '🎃',
      startDoy: doyFromMonthDay(9, 31),
      endDoy: doyFromMonthDay(9, 31),
      preWindowDays: 14,
      rateMult: 1.10,
      trafficMult: 1.10,
      trafficDaysBefore: 0,
      trafficDaysAfter: 0,
      holidayOnlyIds: ['halloween_pumpkins_ftl', 'halloween_costumes_ltl'],
      surgeIds: ['ambient_chocolate_ltl'],
      note: 'Seasonal pumpkins and candy/costume distribution.',
    },
    {
      id: 'veterans_day',
      eventType: 'holiday',
      description: 'A U.S. federal holiday honoring all military veterans who have served in the Armed Forces.',
      name: 'Veterans Day',
      icon: '🎗️',
      startDoy: doyFromMonthDay(10, 11),
      endDoy: doyFromMonthDay(10, 11),
      preWindowDays: 14,
      rateMult: 1.02,
      trafficMult: 1.10,
      trafficDaysBefore: 1,
      trafficDaysAfter: 0,
      holidayOnlyIds: [],
      surgeIds: ['furniture_boxed_ltl'],
      note: 'Mild holiday weekend traffic and retail restocks.',
    },
    {
      id: 'thanksgiving',
      eventType: 'holiday',
      description: 'A national harvest holiday centered on gratitude, family gatherings, and a traditional feast.',
      name: 'Thanksgiving & Black Friday',
      icon: '🦃',
      startDoy: thxDoy,
      endDoy: Math.min(364, thxDoy + 4), // Thu -> Cyber Monday
      preWindowDays: 14,
      rateMult: 1.25,
      trafficMult: 1.48,
      trafficDaysBefore: 2,
      trafficDaysAfter: 1,
      holidayOnlyIds: [],
      surgeIds: ['whole_turkeys_reefer', 'holiday_ham_reefer', 'imp_electronics_ltl', 'imp_electronics_ltl', 'parcel_linehaul_ftl'],
      note: 'Peak food + Black Friday/Cyber Monday retail crunch; heaviest highway congestion.',
    },
    {
      id: 'christmas',
      eventType: 'holiday',
      description: 'An annual winter holiday celebrating generosity, family traditions, and the spirit of giving.',
      name: 'Christmas',
      icon: '🎄',
      startDoy: doyFromMonthDay(11, 25),
      endDoy: doyFromMonthDay(11, 25),
      preWindowDays: 14,
      rateMult: 1.28,
      trafficMult: 1.42,
      trafficDaysBefore: 5,
      trafficDaysAfter: 1,
      holidayOnlyIds: ['christmas_trees_ftl', 'christmas_decor_ltl'],
      surgeIds: ['retail_apparel_ltl', 'imp_electronics_ltl', 'parcel_linehaul_ftl', 'holiday_ham_reefer'],
      note: 'Annual peak freight rates and holiday traffic across all California corridors.',
    },
  ];

  yearCache.set(y, list);
  return list;
}

export function getActiveHolidayContext(absDay) {
  const d = Math.max(0, Math.floor(Number(absDay) || 0));
  const cal = calendarFromAbsDay(d);
  const y = cal.yearIdx;
  const doy = d % 365;

  const activeHolidays = [];
  const preHolidays = [];
  const surgeIds = new Set();
  const onlyIds = new Set();
  let ntdawActive = false;
  let postLnyLull = false;
  let maxRateMult = 1.0;
  let trafficMult = 1.0;

  // Check current year + next year (for pre-windows crossing Dec -> Jan, e.g. New Year's / early LNY)
  const years = [y, y + 1];
  for (const yr of years) {
    const offset = (yr - y) * 365;
    for (const h of getHolidaysForYear(yr)) {
      const start = h.startDoy + offset;
      const end = h.endDoy + offset;
      const preStart = start - (h.preWindowDays || 0);
      if (doy >= start && doy <= end) {
        activeHolidays.push(h);
        if (h.isNtdaw) ntdawActive = true;
        if (h.rateMult > maxRateMult) maxRateMult = h.rateMult;
        for (const id of h.surgeIds || []) surgeIds.add(id);
        for (const id of h.holidayOnlyIds || []) onlyIds.add(id);
      } else if (doy >= preStart && doy < start) {
        preHolidays.push(h);
        // Pre-holiday freight rates ramp up smoothly in the 14-day window
        const rampMult = 1 + (h.rateMult - 1) * 0.65;
        if (rampMult > maxRateMult) maxRateMult = rampMult;
        for (const id of h.surgeIds || []) surgeIds.add(id);
        for (const id of h.holidayOnlyIds || []) onlyIds.add(id);
      }
      // Traffic impact window around holiday dates
      const tStart = start - (h.trafficDaysBefore || 0);
      const tEnd = end + (h.trafficDaysAfter || 0);
      if (doy >= tStart && doy <= tEnd) {
        if (h.trafficMult < 1.0) {
          trafficMult = Math.min(trafficMult, h.trafficMult);
        } else if (h.trafficMult > trafficMult) {
          trafficMult = h.trafficMult;
        }
      }
      // Post-LNY import lull (2 weeks after Lunar New Year)
      if (h.postLullDays && doy > end && doy <= end + h.postLullDays) {
        postLnyLull = true;
      }
    }
  }

  // Christmas trees stop spawning after Dec 15 (strict realism)
  const dec15Doy = doyFromMonthDay(11, 15);
  if (doy > dec15Doy) {
    onlyIds.delete('christmas_trees_ftl');
  }

  return {
    yearIdx: y,
    monthIdx: cal.monthIdx,
    dayOfMonth: cal.dayOfMonth,
    dayOfYear: doy,
    activeHolidays,
    preHolidays,
    ntdawActive,
    postLnyLull,
    rateMult: Math.round(maxRateMult * 100) / 100,
    trafficMult: Math.round(trafficMult * 100) / 100,
    surgeIds,
    onlyIds,
  };
}

export function getHolidaysOnDate(yearIdx, monthIdx, dayOfMonth) {
  const doy = doyFromMonthDay(monthIdx, dayOfMonth);
  const absDay = yearIdx * 365 + doy;
  const ctx = getActiveHolidayContext(absDay);
  return {
    active: ctx.activeHolidays,
    pre: ctx.preHolidays,
    ntdawActive: ctx.ntdawActive,
    postLnyLull: ctx.postLnyLull,
    rateMult: ctx.rateMult,
    trafficMult: ctx.trafficMult,
    surgeIds: [...ctx.surgeIds],
    onlyIds: [...ctx.onlyIds],
  };
}
