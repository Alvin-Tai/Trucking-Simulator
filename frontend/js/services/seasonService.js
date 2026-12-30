/**
 * V6.0.0 Season & Monthly Market Service
 * Pure functions driven by the fixed 365-day simulation calendar.
 */

export const SEASONS = [
  { id: 'winter', name: 'Winter', icon: '❄️', color: '#60a5fa', months: [11, 0, 1] },
  { id: 'spring', name: 'Spring', icon: '🌸', color: '#f472b6', months: [2, 3, 4] },
  { id: 'summer', name: 'Summer', icon: '☀️', color: '#fbbf24', months: [5, 6, 7] },
  { id: 'fall',   name: 'Fall',   icon: '🍂', color: '#fb923c', months: [8, 9, 10] },
];

// Monthly freight market multiplier (0-indexed month: 0=Jan .. 11=Dec)
export const MONTH_MARKET_MULTIPLIERS = [
  0.95, // Jan: post-holiday pullback
  0.90, // Feb: slowest freight month
  0.97, // Mar: spring restock begins
  1.00, // Apr: steady baseline
  1.05, // May: stone fruit / summer kickoff
  1.08, // Jun: CA produce peak
  1.06, // Jul: peak summer cold drinks / produce
  1.04, // Aug: back-to-school
  1.05, // Sep: fall harvest
  1.08, // Oct: retail peak build-up
  1.15, // Nov: Thanksgiving / Black Friday
  1.18, // Dec: Christmas peak
];

export const MONTH_MARKET_NOTES = [
  'Post-holiday lull',
  'Slowest freight month',
  'Spring restock rising',
  'Balanced baseline',
  'Early harvest ramp-up',
  'Summer produce peak',
  'Peak summer demand',
  'Back-to-school freight',
  'Fall harvest active',
  'Retail peak build-up',
  'Thanksgiving & retail surge',
  'Christmas peak season',
];

export const RATE_MULTIPLIER_FLOOR = 0.90;

export function getSeasonForMonth(monthIdx) {
  const m = ((Math.floor(Number(monthIdx) || 0) % 12) + 12) % 12;
  const season = SEASONS.find((s) => s.months.includes(m)) || SEASONS[0];
  return {
    id: season.id,
    name: season.name,
    icon: season.icon,
    color: season.color,
    monthIdx: m,
    monthNumber: m + 1,
    monthMultiplier: MONTH_MARKET_MULTIPLIERS[m],
    marketNote: MONTH_MARKET_NOTES[m],
  };
}

export function getSeasonBadgeText(monthIdx) {
  const s = getSeasonForMonth(monthIdx);
  return `${s.icon} ${s.name}`;
}
