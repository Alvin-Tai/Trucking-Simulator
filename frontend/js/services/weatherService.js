/**
 * V6.2.4 California 10-Region Microclimate Weather & Realistic 72-Hour Forecast Service
 * - 10 non-overlapping contiguous California regions matching getRegionForCoord() 1-to-1
 * - Smooth 12-month temperature interpolation (incl. coastal Sept Indian Summer) — no seasonal cliff jumps
 * - Asymmetric minute-smooth diurnal curve (05:00 low, 15:00 peak) with cloud/fog thermal moderation
 * - NOAA/WRCC-calibrated probabilities with time-of-day bias (morning Tule Fog/marine layer, afternoon dust/monsoon)
 * - Deterministic 3-hour front persistence (avoids Blizzard -> Sunny -> Blizzard flip-flops)
 * - Realistic lead-time forecast uncertainty (Today ~90% accurate / ±2°F -> Day 2 ~58% / ±6°F)
 * - Feeds live weather_speed_mult & weather_closed directly into roadGraphService Dijkstra routing & ETA
 */

import { calendarFromAbsDay } from './clockService.js';
import { getSeasonForMonth } from './seasonService.js';

export const WEATHER_TICK_MINUTES = 60;

export const CLIMATE_REGIONS = [
  {
    id: 'north_coast',
    name: 'North Coast',
    corridors: 'US-101 North, SR-299',
    center: [40.40, -123.55],
    polygon: [
      [42.00, -124.45], [42.00, -122.95], [38.60, -122.65],
      [38.60, -123.50], [40.40, -124.50],
    ],
    // Monthly [lowF, highF] anchors (Jan..Dec) — NOAA Eureka/Crescent City calibrated
    monthlyTempF: [
      [41, 55], [42, 56], [43, 57], [44, 59], [48, 62], [51, 65],
      [53, 66], [53, 67], [51, 68], [48, 64], [44, 59], [41, 55],
    ],
    tempRangeF: { winter: [41, 55], spring: [45, 59], summer: [52, 66], fall: [48, 64] },
  },
  {
    id: 'north_interior',
    name: 'North Interior / Shasta',
    corridors: 'I-5 North (Redding / Shasta)',
    center: [40.60, -121.95],
    polygon: [
      [42.00, -122.95], [42.00, -120.95], [39.75, -120.95],
      [39.75, -122.40], [38.60, -122.65],
    ],
    monthlyTempF: [
      [36, 55], [39, 60], [42, 65], [47, 72], [55, 81], [62, 91],
      [66, 99], [64, 97], [58, 90], [50, 78], [41, 63], [36, 54],
    ],
    tempRangeF: { winter: [36, 56], spring: [48, 73], summer: [64, 96], fall: [50, 77] },
  },
  {
    id: 'sierra_north',
    name: 'Northern Sierra',
    corridors: 'I-80 Donner Pass, US-50 Tahoe',
    center: [39.35, -120.45],
    polygon: [
      [42.00, -120.95], [42.00, -119.95], [38.95, -119.95],
      [38.55, -120.95],
    ],
    // Truckee / Donner Pass (~6,000-7,000 ft)
    monthlyTempF: [
      [16, 37], [18, 40], [22, 44], [27, 51], [34, 60], [41, 70],
      [46, 79], [44, 78], [38, 72], [30, 60], [22, 46], [17, 37],
    ],
    tempRangeF: { winter: [17, 38], spring: [28, 52], summer: [44, 76], fall: [30, 59] },
  },
  {
    id: 'bay_area',
    name: 'SF Bay Area',
    corridors: 'I-80, I-880, I-680, US-101, SR-4 (West)',
    center: [37.72, -122.50],
    polygon: [
      [38.60, -123.50], [38.60, -122.05], [36.95, -121.75],
      [36.95, -122.35], [37.90, -123.15],
    ],
    // Note September Indian Summer peak (warmest month on the Bay coast)
    monthlyTempF: [
      [46, 58], [48, 61], [49, 63], [50, 65], [52, 67], [54, 70],
      [55, 70], [56, 71], [56, 74], [54, 71], [49, 64], [46, 58],
    ],
    tempRangeF: { winter: [47, 59], spring: [50, 65], summer: [55, 70], fall: [53, 70] },
  },
  {
    id: 'sac_valley',
    name: 'Sacramento Valley',
    corridors: 'I-5, SR-99 (Chico / Yuba City / SAC)',
    center: [38.80, -121.65],
    polygon: [
      [39.75, -122.40], [39.75, -120.95], [38.55, -120.95],
      [38.10, -120.95], [38.10, -122.05], [38.60, -122.05],
    ],
    monthlyTempF: [
      [38, 55], [41, 61], [44, 66], [47, 73], [53, 82], [58, 90],
      [61, 95], [60, 93], [57, 88], [50, 77], [42, 64], [37, 54],
    ],
    tempRangeF: { winter: [39, 57], spring: [48, 74], summer: [60, 93], fall: [50, 76] },
  },
  {
    id: 'central_coast',
    name: 'Central Coast',
    corridors: 'US-101 (Monterey / SLO / Santa Barbara)',
    center: [35.80, -121.05],
    polygon: [
      [36.95, -122.35], [36.95, -121.35], [34.55, -120.55],
      [34.55, -121.25], [35.70, -121.75],
    ],
    monthlyTempF: [
      [44, 61], [46, 63], [47, 64], [48, 66], [51, 68], [53, 71],
      [55, 72], [55, 73], [54, 75], [51, 72], [46, 66], [44, 61],
    ],
    tempRangeF: { winter: [45, 62], spring: [49, 66], summer: [54, 72], fall: [50, 71] },
  },
  {
    id: 'san_joaquin',
    name: 'San Joaquin Valley',
    corridors: 'I-5, SR-99 (STK / Modesto / FRS / Bakersfield)',
    center: [36.50, -119.95],
    polygon: [
      [38.10, -122.05], [38.10, -120.95], [37.40, -119.85],
      [35.20, -118.40], [34.55, -118.40], [34.55, -120.55],
      [36.95, -121.35], [36.95, -121.75],
    ],
    monthlyTempF: [
      [39, 55], [42, 62], [46, 68], [50, 75], [57, 84], [64, 93],
      [70, 99], [68, 97], [63, 91], [54, 80], [44, 66], [38, 55],
    ],
    tempRangeF: { winter: [40, 57], spring: [51, 76], summer: [67, 96], fall: [54, 79] },
  },
  {
    id: 'sierra_south',
    name: 'Southern Sierra',
    corridors: 'SR-4 (East), US-395, Yosemite Passes',
    center: [37.65, -118.95],
    polygon: [
      [38.55, -120.95], [38.95, -119.95], [37.40, -118.40],
      [37.40, -119.85],
    ],
    monthlyTempF: [
      [19, 41], [21, 44], [25, 48], [30, 55], [37, 64], [44, 73],
      [49, 81], [48, 80], [42, 74], [33, 62], [25, 49], [19, 40],
    ],
    tempRangeF: { winter: [20, 42], spring: [31, 56], summer: [47, 78], fall: [33, 62] },
  },
  {
    id: 'socal_coast',
    name: 'SoCal Coast / Basin',
    corridors: 'I-5, I-10, I-405, I-710, US-101 (LA / LB / SD)',
    center: [33.75, -118.30],
    polygon: [
      [34.55, -120.55], [34.55, -117.35], [32.53, -117.12],
      [32.53, -117.50], [33.55, -118.55], [34.05, -119.45],
    ],
    // Mild coastal/basin highs (Aug/Sep warmest)
    monthlyTempF: [
      [48, 66], [49, 67], [51, 68], [54, 70], [57, 72], [60, 75],
      [64, 80], [65, 82], [64, 82], [59, 77], [52, 71], [48, 66],
    ],
    tempRangeF: { winter: [48, 66], spring: [54, 70], summer: [63, 79], fall: [58, 77] },
  },
  {
    id: 'desert_passes',
    name: 'Desert & Mountain Passes',
    corridors: 'I-15 Cajon Pass, I-10 Banning Pass, I-8',
    center: [34.85, -116.25],
    polygon: [
      [37.40, -119.85], [37.40, -118.40], [35.00, -114.63],
      [32.72, -114.50], [32.53, -117.12], [34.55, -117.35],
      [34.55, -118.40], [35.20, -118.40],
    ],
    monthlyTempF: [
      [39, 64], [43, 69], [48, 75], [54, 82], [63, 91], [72, 101],
      [78, 107], [77, 106], [70, 99], [58, 87], [46, 73], [39, 63],
    ],
    tempRangeF: { winter: [40, 65], spring: [55, 83], summer: [76, 105], fall: [58, 86] },
  },
];

// High-contrast colors so snow, blizzard, and fog are unmistakable on light OSM tiles
export const WEATHER_DEFS = {
  clear:         { label: 'Sunny',            icon: '☀️', speedMult: 1.00, severity: 'none',     overlayColor: null,      closesRoad: false },
  partly_cloudy: { label: 'Partly Cloudy',    icon: '⛅', speedMult: 1.00, severity: 'none',     overlayColor: null,      closesRoad: false },
  // V6.3.0: Recalibrated to California 55 mph truck speed limit baseline (light weather
  // mostly slows passenger cars from 65-70 mph down toward 55 mph, not trucks below 45 mph).
  breezy:        { label: 'Breezy',           icon: '💨', speedMult: 0.96, severity: 'mild',     overlayColor: '#64748b', closesRoad: false },
  light_rain:    { label: 'Light Rain',       icon: '🌦️', speedMult: 0.95, severity: 'mild',     overlayColor: '#38bdf8', closesRoad: false },
  light_fog:     { label: 'Light Fog',        icon: '🌫️', speedMult: 0.90, severity: 'moderate', overlayColor: '#94a3b8', closesRoad: false },
  heavy_rain:    { label: 'Heavy Rain',       icon: '🌧️', speedMult: 0.84, severity: 'moderate', overlayColor: '#0284c7', closesRoad: false },
  high_wind:     { label: 'High Wind',        icon: '🌬️', speedMult: 0.82, severity: 'moderate', overlayColor: '#8b5cf6', closesRoad: false },
  tule_fog:      { label: 'Dense Tule Fog',   icon: '🌁', speedMult: 0.60, severity: 'high',     overlayColor: '#475569', closesRoad: false },
  snow:          { label: 'Snow / Chains',    icon: '🌨️', speedMult: 0.58, severity: 'high',     overlayColor: '#3b82f6', closesRoad: false },
  dust_storm:    { label: 'Dust Storm',       icon: '🏜️', speedMult: 0.55, severity: 'high',     overlayColor: '#d97706', closesRoad: false },
  blizzard:      { label: 'Blizzard',         icon: '❄️', speedMult: 0.00, severity: 'severe',   overlayColor: '#4338ca', closesRoad: true  },
  flash_flood:   { label: 'Flash Flood',      icon: '⛈️', speedMult: 0.00, severity: 'severe',   overlayColor: '#1d4ed8', closesRoad: true  },
};

// Realistic NOAA/WRCC-calibrated baseline seasonal probabilities
const REGION_PROBS = {
  north_coast: {
    winter: [['light_rain', 0.28], ['heavy_rain', 0.14], ['partly_cloudy', 0.24], ['light_fog', 0.14], ['clear', 0.20]],
    spring: [['partly_cloudy', 0.30], ['clear', 0.30], ['light_rain', 0.16], ['light_fog', 0.14], ['breezy', 0.10]],
    summer: [['clear', 0.40], ['partly_cloudy', 0.30], ['light_fog', 0.20], ['breezy', 0.10]],
    fall:   [['clear', 0.38], ['partly_cloudy', 0.26], ['light_rain', 0.16], ['light_fog', 0.12], ['breezy', 0.08]],
  },
  north_interior: {
    winter: [['clear', 0.28], ['partly_cloudy', 0.26], ['light_rain', 0.24], ['heavy_rain', 0.10], ['light_fog', 0.08], ['snow', 0.04]],
    spring: [['clear', 0.50], ['partly_cloudy', 0.26], ['light_rain', 0.12], ['breezy', 0.12]],
    summer: [['clear', 0.78], ['partly_cloudy', 0.14], ['breezy', 0.08]],
    fall:   [['clear', 0.56], ['partly_cloudy', 0.24], ['breezy', 0.10], ['light_rain', 0.08], ['snow', 0.02]],
  },
  sierra_north: {
    winter: [['clear', 0.28], ['partly_cloudy', 0.26], ['snow', 0.20], ['high_wind', 0.12], ['light_fog', 0.10], ['blizzard', 0.04]],
    spring: [['clear', 0.40], ['partly_cloudy', 0.26], ['snow', 0.10], ['light_rain', 0.12], ['breezy', 0.08], ['high_wind', 0.04]],
    summer: [['clear', 0.68], ['partly_cloudy', 0.20], ['breezy', 0.09], ['light_rain', 0.03]],
    fall:   [['clear', 0.48], ['partly_cloudy', 0.24], ['snow', 0.07], ['breezy', 0.11], ['light_rain', 0.06], ['high_wind', 0.04]],
  },
  bay_area: {
    winter: [['clear', 0.34], ['partly_cloudy', 0.26], ['light_rain', 0.20], ['heavy_rain', 0.07], ['light_fog', 0.09], ['breezy', 0.04]],
    spring: [['clear', 0.48], ['partly_cloudy', 0.26], ['breezy', 0.12], ['light_fog', 0.10], ['light_rain', 0.04]],
    summer: [['clear', 0.48], ['partly_cloudy', 0.26], ['light_fog', 0.16], ['breezy', 0.10]],
    fall:   [['clear', 0.52], ['partly_cloudy', 0.24], ['light_fog', 0.09], ['breezy', 0.09], ['light_rain', 0.06]],
  },
  sac_valley: {
    winter: [['clear', 0.34], ['partly_cloudy', 0.26], ['light_fog', 0.12], ['tule_fog', 0.07], ['light_rain', 0.16], ['heavy_rain', 0.05]],
    spring: [['clear', 0.58], ['partly_cloudy', 0.24], ['breezy', 0.09], ['light_rain', 0.06], ['light_fog', 0.03]],
    summer: [['clear', 0.82], ['partly_cloudy', 0.12], ['breezy', 0.06]],
    fall:   [['clear', 0.62], ['partly_cloudy', 0.22], ['light_fog', 0.07], ['breezy', 0.05], ['light_rain', 0.04]],
  },
  central_coast: {
    winter: [['clear', 0.40], ['partly_cloudy', 0.26], ['light_rain', 0.15], ['light_fog', 0.09], ['heavy_rain', 0.04], ['breezy', 0.06]],
    spring: [['clear', 0.48], ['partly_cloudy', 0.26], ['breezy', 0.14], ['light_fog', 0.08], ['light_rain', 0.04]],
    summer: [['clear', 0.50], ['partly_cloudy', 0.26], ['light_fog', 0.15], ['breezy', 0.09]],
    fall:   [['clear', 0.54], ['partly_cloudy', 0.24], ['breezy', 0.09], ['light_fog', 0.08], ['light_rain', 0.05]],
  },
  san_joaquin: {
    winter: [['clear', 0.32], ['partly_cloudy', 0.26], ['light_fog', 0.12], ['tule_fog', 0.09], ['light_rain', 0.16], ['heavy_rain', 0.05]],
    spring: [['clear', 0.62], ['partly_cloudy', 0.22], ['breezy', 0.09], ['light_rain', 0.05], ['light_fog', 0.02]],
    summer: [['clear', 0.84], ['partly_cloudy', 0.10], ['breezy', 0.06]],
    fall:   [['clear', 0.64], ['partly_cloudy', 0.20], ['light_fog', 0.07], ['breezy', 0.06], ['light_rain', 0.03]],
  },
  sierra_south: {
    winter: [['clear', 0.32], ['partly_cloudy', 0.25], ['snow', 0.18], ['high_wind', 0.12], ['light_fog', 0.10], ['blizzard', 0.03]],
    spring: [['clear', 0.44], ['partly_cloudy', 0.26], ['breezy', 0.12], ['snow', 0.08], ['light_rain', 0.06], ['high_wind', 0.04]],
    summer: [['clear', 0.70], ['partly_cloudy', 0.18], ['breezy', 0.09], ['light_rain', 0.03]],
    fall:   [['clear', 0.52], ['partly_cloudy', 0.24], ['breezy', 0.10], ['snow', 0.06], ['high_wind', 0.04], ['light_rain', 0.04]],
  },
  socal_coast: {
    winter: [['clear', 0.48], ['partly_cloudy', 0.26], ['light_rain', 0.14], ['heavy_rain', 0.056], ['breezy', 0.06], ['flash_flood', 0.004]],
    spring: [['clear', 0.58], ['partly_cloudy', 0.26], ['breezy', 0.08], ['light_fog', 0.05], ['light_rain', 0.03]],
    summer: [['clear', 0.74], ['partly_cloudy', 0.16], ['light_fog', 0.06], ['breezy', 0.04]],
    fall:   [['clear', 0.64], ['partly_cloudy', 0.22], ['breezy', 0.07], ['high_wind', 0.04], ['light_rain', 0.03]],
  },
  desert_passes: {
    winter: [['clear', 0.52], ['partly_cloudy', 0.24], ['breezy', 0.12], ['high_wind', 0.08], ['light_rain', 0.04]],
    spring: [['clear', 0.56], ['partly_cloudy', 0.20], ['breezy', 0.12], ['high_wind', 0.09], ['dust_storm', 0.03]],
    summer: [['clear', 0.66], ['partly_cloudy', 0.14], ['breezy', 0.09], ['high_wind', 0.065], ['dust_storm', 0.04], ['flash_flood', 0.005]],
    fall:   [['clear', 0.60], ['partly_cloudy', 0.18], ['breezy', 0.11], ['high_wind', 0.08], ['dust_storm', 0.03]],
  },
};

// Plausible forecast-miss substitutions (never predicts Blizzard when actual is Dust Storm)
const FORECAST_NEIGHBORS = {
  clear:         ['partly_cloudy'],
  partly_cloudy: ['clear', 'breezy', 'light_rain'],
  breezy:        ['partly_cloudy', 'high_wind'],
  light_rain:    ['partly_cloudy', 'heavy_rain'],
  heavy_rain:    ['light_rain', 'partly_cloudy'],
  light_fog:     ['partly_cloudy', 'tule_fog'],
  tule_fog:      ['light_fog', 'partly_cloudy'],
  high_wind:     ['breezy', 'dust_storm'],
  dust_storm:    ['high_wind', 'breezy'],
  snow:          ['partly_cloudy', 'light_rain', 'blizzard'],
  blizzard:      ['snow', 'high_wind'],
  flash_flood:   ['heavy_rain', 'light_rain'],
};

function seededUnit(seedInt, key) {
  let h = 2166136261 ^ Math.imul(seedInt | 0, 374761393);
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Apply realistic time-of-day probability weights:
 * - Fog / Tule Fog peaks late night through mid-morning (22:00–10:00)
 * - Desert flash floods & dust storms peak during afternoon heating (13:00–20:00)
 */
function applyTimeOfDayWeights(baseTable, hourOfDay) {
  const isFogWindow = hourOfDay >= 22 || hourOfDay < 10;
  const isAfternoon = hourOfDay >= 13 && hourOfDay <= 20;
  const weighted = baseTable.map(([type, p]) => {
    let w = p;
    if (type === 'tule_fog') {
      w *= isFogWindow ? 2.1 : (hourOfDay >= 12 && hourOfDay <= 18 ? 0.15 : 0.7);
    } else if (type === 'light_fog') {
      w *= isFogWindow ? 1.6 : (hourOfDay >= 12 && hourOfDay <= 17 ? 0.35 : 0.85);
    } else if (type === 'flash_flood' || type === 'dust_storm') {
      w *= isAfternoon ? 2.2 : (hourOfDay >= 0 && hourOfDay <= 8 ? 0.2 : 0.8);
    }
    return [type, w];
  });
  const total = weighted.reduce((acc, [, w]) => acc + w, 0) || 1;
  return weighted.map(([type, w]) => [type, w / total]);
}

function pickFromTable(table, u) {
  let acc = 0;
  for (const [type, p] of table) {
    acc += p;
    if (u <= acc) return type;
  }
  return table[0][0];
}

function rollRawBlockWeather(region, blockIdx) {
  const blockStartMin = blockIdx * 180;
  const absDay = Math.floor(blockStartMin / 1440);
  const hourOfDay = Math.floor((blockStartMin % 1440) / 60);
  const cal = calendarFromAbsDay(absDay);
  const season = getSeasonForMonth(cal.monthIdx);
  const baseTable = REGION_PROBS[region.id]?.[season.id] || REGION_PROBS.san_joaquin.spring;
  const table = applyTimeOfDayWeights(baseTable, hourOfDay);
  const u = seededUnit(blockIdx, `wx_${region.id}`);
  return pickFromTable(table, u);
}

/**
 * Deterministic 1-step persistence so fronts stay coherent across adjacent 3-hour blocks
 * (~65% chance to continue the prior block's condition if plausible for the time of day).
 */
function resolveBlockWeatherType(region, blockIdx) {
  const currentRoll = rollRawBlockWeather(region, blockIdx);
  if (blockIdx <= 0) return currentRoll;
  const prevRoll = rollRawBlockWeather(region, blockIdx - 1);
  const hourOfDay = Math.floor(((blockIdx * 180) % 1440) / 60);
  const persistRoll = seededUnit(blockIdx, `persist_${region.id}`);
  // Let morning fog burn off naturally after 11:00
  if ((prevRoll === 'tule_fog' || prevRoll === 'light_fog') && hourOfDay >= 11 && hourOfDay <= 17) {
    return currentRoll;
  }
  if (persistRoll < 0.62) return prevRoll;
  return currentRoll;
}

/**
 * Smooth 12-month linear interpolation around mid-month anchors (no seasonal cliff jumps).
 */
function getInterpolatedMonthlyTempRange(region, absDay) {
  const anchors = region.monthlyTempF;
  if (!Array.isArray(anchors) || anchors.length !== 12) {
    return region.tempRangeF.spring || [50, 75];
  }
  const cal = calendarFromAbsDay(absDay);
  const m = cal.monthIdx; // 0..11
  const dom = cal.dayOfMonth || 15;
  const monthPos = dom / 30.4; // ~0..1
  let mA = m;
  let mB = m;
  let t = 0;
  if (monthPos < 0.5) {
    mA = (m + 11) % 12;
    mB = m;
    t = monthPos + 0.5;
  } else {
    mA = m;
    mB = (m + 1) % 12;
    t = monthPos - 0.5;
  }
  const [loA, hiA] = anchors[mA];
  const [loB, hiB] = anchors[mB];
  return [loA + (loB - loA) * t, hiA + (hiB - hiA) * t];
}

/**
 * Asymmetric diurnal curve (minute-smooth):
 * - Daily minimum at 05:00 (5.0 h)
 * - Daily peak at 15:00 (15.0 h) -> 10h warming, 14h cooling
 */
function getDiurnalFactor(minOfDay) {
  const h = (((Number(minOfDay) || 0) % 1440) + 1440) % 1440 / 60;
  if (h >= 5 && h <= 15) {
    const x = (h - 5) / 10; // 0..1
    return 0.5 - 0.5 * Math.cos(x * Math.PI);
  }
  const x = h > 15 ? (h - 15) / 14 : (h + 9) / 14; // 0..1
  return 0.5 + 0.5 * Math.cos(x * Math.PI);
}

function isSevereClosureEligible(edge, weatherType) {
  if (!edge) return false;
  if (weatherType === 'blizzard') {
    return (edge.highway === 'I-80' || edge.highway === 'US-50') && edge.area_type === 'rural';
  }
  if (weatherType === 'flash_flood') {
    return (edge.highway === 'I-15' || edge.highway === 'I-10' || edge.highway === 'I-8') && edge.area_type === 'rural';
  }
  return false;
}

export function getRegionForCoord(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'san_joaquin';
  // Northern & Southern Sierra
  if (lat >= 38.55 && lng >= -120.95) return 'sierra_north';
  if (lat >= 37.40 && lat < 38.55 && lng >= -119.85) return 'sierra_south';
  // Desert & Mountain Passes
  if (lat <= 35.20 && lng >= -117.35) return 'desert_passes';
  if (lat > 35.20 && lat <= 37.40 && lng >= -118.40) return 'desert_passes';
  // SoCal Coast / Basin
  if (lat <= 34.55) return 'socal_coast';
  // North Coast & North Interior
  if (lat >= 38.60 && lng <= -122.65) return 'north_coast';
  if (lat >= 39.75 && lng > -122.65 && lng < -120.95) return 'north_interior';
  // SF Bay Area & Sacramento Valley
  if (lat >= 36.95 && lat < 38.60 && lng <= -122.05) return 'bay_area';
  if (lat >= 38.10 && lat < 39.75 && lng > -122.65 && lng < -120.95) return 'sac_valley';
  // Central Coast (matches diagonal polygon edge from [34.55,-120.55] to [36.95,-121.35])
  if (lat > 34.55 && lat < 36.95 && lng <= -120.55 - ((lat - 34.55) / 2.40) * 0.80) return 'central_coast';
  // San Joaquin Valley
  return 'san_joaquin';
}

export function getWeatherForRegionAtMin(regionId, simTimeMin) {
  const region = CLIMATE_REGIONS.find((r) => r.id === regionId) || CLIMATE_REGIONS[6];
  const minVal = Math.max(0, Number(simTimeMin) || 0);
  const blockIdx = Math.floor(minVal / 180);
  const absDay = Math.floor(minVal / 1440);
  const minOfDay = minVal % 1440;
  const cal = calendarFromAbsDay(absDay);
  const season = getSeasonForMonth(cal.monthIdx);

  const type = resolveBlockWeatherType(region, blockIdx);
  const def = WEATHER_DEFS[type] || WEATHER_DEFS.clear;

  let [tLo, tHi] = getInterpolatedMonthlyTempRange(region, absDay);
  const dayJitter = (seededUnit(absDay, `tmp_${region.id}`) - 0.5) * 6;
  const span = Math.max(6, tHi - tLo);

  // Realistic cloud/fog thermal moderation instead of blunt -7°F drops day and night
  if (type === 'tule_fog' || type === 'light_fog' || type === 'light_rain' || type === 'heavy_rain') {
    tLo += span * 0.14; // cloud/fog blanket keeps overnight low warmer
    tHi -= span * 0.24; // blocks daytime sun so afternoon stays cooler
  } else if (type === 'snow' || type === 'blizzard') {
    tLo -= 2;
    tHi -= 5;
  } else if (type === 'partly_cloudy') {
    tHi -= span * 0.08;
  }
  const diurnal = getDiurnalFactor(minOfDay);
  const tempF = Math.round(tLo + Math.max(2, tHi - tLo) * diurnal + dayJitter);

  return {
    regionId: region.id,
    regionName: region.name,
    corridors: region.corridors,
    center: region.center,
    polygon: region.polygon,
    seasonId: season.id,
    type,
    label: def.label,
    icon: def.icon,
    speedMult: def.speedMult,
    severity: def.severity,
    overlayColor: def.overlayColor,
    closesRoad: def.closesRoad,
    tempF,
  };
}

export function getAllRegionsWeather(simTimeMin) {
  return CLIMATE_REGIONS.map((r) => getWeatherForRegionAtMin(r.id, simTimeMin));
}

/**
 * 72-Hour Forecast with realistic lead-time error:
 * - offset 0 (Today): ~90% exact condition match, temp error ±2°F
 * - offset 1 (Tomorrow): ~75% exact match, temp error ±4°F
 * - offset 2 (+2 days): ~58% exact match, temp error ±6°F
 * Deterministic per (regionId, targetAbsDay, baseAbsDay) so it stays stable until the day rolls over.
 */
export function getWeatherForecast(simTimeMin, days = 3) {
  const baseAbsDay = Math.max(0, Math.floor((Number(simTimeMin) || 0) / 1440));
  return CLIMATE_REGIONS.map((region) => {
    const daySummaries = [];
    for (let offset = 0; offset < days; offset++) {
      const absDay = baseAbsDay + offset;
      const cal = calendarFromAbsDay(absDay);
      const samples = [
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 5 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 10 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 15 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 21 * 60),
      ];
      const trueWorst = samples.reduce((a, b) => (b.speedMult < a.speedMult ? b : a), samples[0]);
      const trueLowF = Math.min(...samples.map((s) => s.tempF));
      const trueHighF = Math.max(...samples.map((s) => s.tempF));

      // Apply realistic lead-time forecast uncertainty
      const accuracy = offset === 0 ? 0.90 : (offset === 1 ? 0.75 : 0.58);
      const maxTempErr = offset === 0 ? 2 : (offset === 1 ? 4 : 6);
      const condRoll = seededUnit(baseAbsDay * 37 + absDay, `fc_cond_${region.id}`);
      let fcType = trueWorst.type;
      if (condRoll > accuracy) {
        const choices = FORECAST_NEIGHBORS[trueWorst.type] || ['partly_cloudy'];
        const pickIdx = Math.floor(seededUnit(baseAbsDay * 19 + absDay, `fc_pick_${region.id}`) * choices.length);
        fcType = choices[Math.min(choices.length - 1, pickIdx)];
      }
      const fcDef = WEATHER_DEFS[fcType] || WEATHER_DEFS.clear;

      const loErr = Math.round((seededUnit(baseAbsDay * 13 + absDay, `fc_lo_${region.id}`) - 0.5) * 2 * maxTempErr);
      const hiErr = Math.round((seededUnit(baseAbsDay * 29 + absDay, `fc_hi_${region.id}`) - 0.5) * 2 * maxTempErr);
      let lowF = trueLowF + loErr;
      let highF = trueHighF + hiErr;
      if (lowF > highF) [lowF, highF] = [highF, lowF];

      daySummaries.push({
        offset,
        label: offset === 0 ? 'Today' : (offset === 1 ? 'Tomorrow' : `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth}`),
        dateLabel: `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth}`,
        type: fcType,
        weatherLabel: fcDef.label,
        icon: fcDef.icon,
        severity: fcDef.severity,
        speedMult: fcDef.speedMult,
        lowF,
        highF,
        hasWarning: fcDef.severity === 'high' || fcDef.severity === 'severe',
      });
    }
    return {
      regionId: region.id,
      regionName: region.name,
      corridors: region.corridors,
      days: daySummaries,
    };
  });
}

export function applyWeatherToGraph(roadGraph, simTimeMin) {
  if (!roadGraph?.edges || !roadGraph?.nodes) return { closedCount: 0, affectedCount: 0 };
  const byRegion = new Map();
  for (const r of CLIMATE_REGIONS) {
    byRegion.set(r.id, getWeatherForRegionAtMin(r.id, simTimeMin));
  }
  let closedCount = 0;
  let affectedCount = 0;
  for (const e of roadGraph.edges.values()) {
    const u = roadGraph.nodes.get(e.from);
    const v = roadGraph.nodes.get(e.to);
    const lat = u && v ? (u.lat + v.lat) / 2 : (u?.lat ?? 36.5);
    const lng = u && v ? (u.lng + v.lng) / 2 : (u?.lng ?? -120.5);
    const regionId = getRegionForCoord(lat, lng);
    const wx = byRegion.get(regionId) || byRegion.get('san_joaquin');
    const isClosedByWeather = wx.closesRoad && isSevereClosureEligible(e, wx.type);
    e.weather_region = regionId;
    e.weather_type = wx.type;
    e.weather_label = wx.label;
    e.weather_icon = wx.icon;
    e.weather_severity = wx.severity;
    e.weather_speed_mult = isClosedByWeather ? 0.0 : (wx.closesRoad ? 0.55 : wx.speedMult);
    e.weather_temp_f = wx.tempF;
    e.weather_closed = isClosedByWeather;
    if (isClosedByWeather) closedCount++;
    else if (e.weather_speed_mult < 1.0) affectedCount++;
  }
  return { closedCount, affectedCount, regions: [...byRegion.values()] };
}
