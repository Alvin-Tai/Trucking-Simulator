/**
 * V6.1.0 California Regional Weather & 72-Hour Forecast Service
 * Pure, deterministic functions driven by sim_time_min (zero drift on reload).
 * Uses 5 California climate regions so 10-mi segments inherit realistic localized
 * weather and speed multipliers with negligible CPU cost.
 */

import { calendarFromAbsDay } from './clockService.js';
import { getSeasonForMonth } from './seasonService.js';

export const WEATHER_TICK_MINUTES = 60; // hourly evolution

// Non-overlapping contiguous climate zones covering California (mirrors getRegionForCoord)
export const CLIMATE_REGIONS = [
  {
    id: 'coastal_bay',
    name: 'Coastal / Bay Area',
    corridors: 'I-80, I-880, US-101, SR-4 (West)',
    center: [37.90, -122.65],
    polygon: [
      [42.00, -124.45], [42.00, -122.40], [38.60, -122.05],
      [36.50, -121.65], [34.55, -120.70], [34.55, -121.35],
      [36.60, -122.35], [38.00, -123.35], [40.40, -124.50],
    ],
    tempRangeF: { winter: [46, 60], spring: [50, 66], summer: [54, 72], fall: [52, 68] },
  },
  {
    id: 'sierra',
    name: 'Sierra Mountains',
    corridors: 'I-80 Donner Pass, US-50 Tahoe',
    center: [39.35, -120.45],
    polygon: [
      [42.00, -120.95], [42.00, -119.95], [38.95, -119.95],
      [37.40, -118.40], [37.40, -119.85], [38.55, -120.95],
    ],
    tempRangeF: { winter: [18, 38], spring: [30, 55], summer: [48, 78], fall: [32, 58] },
  },
  {
    id: 'central_valley',
    name: 'Central Valley',
    corridors: 'I-5, SR-99, SR-4 (Stockton), US-50',
    center: [37.35, -120.85],
    polygon: [
      [42.00, -122.40], [42.00, -120.95], [38.55, -120.95],
      [37.40, -119.85], [35.20, -118.40], [34.55, -118.40],
      [34.55, -120.70], [36.50, -121.65], [38.60, -122.05],
    ],
    tempRangeF: { winter: [38, 58], spring: [50, 78], summer: [66, 102], fall: [50, 82] },
  },
  {
    id: 'socal_basin',
    name: 'Southern Coast / Basin',
    corridors: 'I-5, I-10, I-405, I-710, US-101',
    center: [33.75, -118.45],
    polygon: [
      [34.55, -120.70], [34.55, -117.35], [32.53, -117.12],
      [32.53, -117.45], [33.55, -118.55], [34.05, -119.45],
      [34.45, -120.70],
    ],
    tempRangeF: { winter: [49, 67], spring: [54, 73], summer: [64, 88], fall: [56, 78] },
  },
  {
    id: 'desert_passes',
    name: 'Mountain Passes & Desert',
    corridors: 'I-15 Cajon Pass, I-10 Banning Pass, I-8',
    center: [34.95, -116.35],
    polygon: [
      [37.40, -119.85], [37.40, -118.40], [35.00, -114.63],
      [32.72, -114.50], [32.53, -117.12], [34.55, -117.35],
      [34.55, -118.40], [35.20, -118.40],
    ],
    tempRangeF: { winter: [38, 62], spring: [50, 80], summer: [72, 108], fall: [52, 84] },
  },
];

export const WEATHER_DEFS = {
  clear:         { label: 'Clear',            icon: '☀️', speedMult: 1.00, severity: 'none',     overlayColor: null,      closesRoad: false },
  partly_cloudy: { label: 'Partly Cloudy',    icon: '⛅', speedMult: 1.00, severity: 'none',     overlayColor: null,      closesRoad: false },
  breezy:        { label: 'Breezy',           icon: '💨', speedMult: 0.90, severity: 'mild',     overlayColor: '#94a3b8', closesRoad: false },
  light_rain:    { label: 'Light Rain',       icon: '🌦️', speedMult: 0.90, severity: 'mild',     overlayColor: '#38bdf8', closesRoad: false },
  light_fog:     { label: 'Light Fog',        icon: '🌫️', speedMult: 0.78, severity: 'moderate', overlayColor: '#cbd5e1', closesRoad: false },
  heavy_rain:    { label: 'Heavy Rain',       icon: '🌧️', speedMult: 0.75, severity: 'moderate', overlayColor: '#0284c7', closesRoad: false },
  high_wind:     { label: 'High Wind',        icon: '🌬️', speedMult: 0.75, severity: 'moderate', overlayColor: '#a78bfa', closesRoad: false },
  tule_fog:      { label: 'Dense Tule Fog',   icon: '🌁', speedMult: 0.58, severity: 'high',     overlayColor: '#94a3b8', closesRoad: false },
  snow:          { label: 'Snow / Chains',    icon: '🌨️', speedMult: 0.60, severity: 'high',     overlayColor: '#e2e8f0', closesRoad: false },
  dust_storm:    { label: 'Dust Storm',       icon: '🏜️', speedMult: 0.55, severity: 'high',     overlayColor: '#d97706', closesRoad: false },
  blizzard:      { label: 'Blizzard',         icon: '❄️', speedMult: 0.00, severity: 'severe',   overlayColor: '#f8fafc', closesRoad: true  },
  flash_flood:   { label: 'Flash Flood',      icon: '⛈️', speedMult: 0.00, severity: 'severe',   overlayColor: '#1d4ed8', closesRoad: true  },
};

// Seasonal weather probability tables per climate region
const REGION_PROBS = {
  coastal_bay: {
    winter: [['clear', 0.25], ['partly_cloudy', 0.25], ['light_rain', 0.24], ['heavy_rain', 0.12], ['light_fog', 0.10], ['breezy', 0.04]],
    spring: [['clear', 0.42], ['partly_cloudy', 0.30], ['breezy', 0.12], ['light_fog', 0.10], ['light_rain', 0.06]],
    summer: [['clear', 0.48], ['partly_cloudy', 0.28], ['light_fog', 0.14], ['breezy', 0.10]],
    fall:   [['clear', 0.45], ['partly_cloudy', 0.28], ['light_fog', 0.10], ['breezy', 0.09], ['light_rain', 0.08]],
  },
  central_valley: {
    winter: [['clear', 0.24], ['partly_cloudy', 0.22], ['light_fog', 0.18], ['tule_fog', 0.16], ['light_rain', 0.14], ['heavy_rain', 0.06]],
    spring: [['clear', 0.52], ['partly_cloudy', 0.28], ['breezy', 0.10], ['light_rain', 0.07], ['light_fog', 0.03]],
    summer: [['clear', 0.78], ['partly_cloudy', 0.14], ['breezy', 0.08]],
    fall:   [['clear', 0.58], ['partly_cloudy', 0.24], ['light_fog', 0.08], ['breezy', 0.06], ['light_rain', 0.04]],
  },
  sierra: {
    winter: [['partly_cloudy', 0.24], ['clear', 0.18], ['snow', 0.30], ['high_wind', 0.12], ['blizzard', 0.10], ['light_fog', 0.06]],
    spring: [['clear', 0.36], ['partly_cloudy', 0.28], ['breezy', 0.14], ['light_rain', 0.12], ['snow', 0.08], ['high_wind', 0.02]],
    summer: [['clear', 0.62], ['partly_cloudy', 0.24], ['breezy', 0.10], ['light_rain', 0.04]],
    fall:   [['clear', 0.44], ['partly_cloudy', 0.26], ['breezy', 0.12], ['light_rain', 0.08], ['snow', 0.08], ['high_wind', 0.02]],
  },
  socal_basin: {
    winter: [['clear', 0.42], ['partly_cloudy', 0.26], ['light_rain', 0.16], ['heavy_rain', 0.08], ['breezy', 0.06], ['flash_flood', 0.02]],
    spring: [['clear', 0.56], ['partly_cloudy', 0.28], ['breezy', 0.08], ['light_fog', 0.05], ['light_rain', 0.03]],
    summer: [['clear', 0.72], ['partly_cloudy', 0.18], ['light_fog', 0.06], ['breezy', 0.04]],
    fall:   [['clear', 0.60], ['partly_cloudy', 0.24], ['breezy', 0.08], ['high_wind', 0.05], ['light_rain', 0.03]],
  },
  desert_passes: {
    winter: [['clear', 0.46], ['partly_cloudy', 0.24], ['breezy', 0.14], ['high_wind', 0.10], ['light_rain', 0.06]],
    spring: [['clear', 0.52], ['partly_cloudy', 0.20], ['breezy', 0.14], ['high_wind', 0.10], ['dust_storm', 0.04]],
    summer: [['clear', 0.60], ['partly_cloudy', 0.16], ['breezy', 0.10], ['high_wind', 0.07], ['dust_storm', 0.05], ['flash_flood', 0.02]],
    fall:   [['clear', 0.56], ['partly_cloudy', 0.20], ['breezy', 0.12], ['high_wind', 0.08], ['dust_storm', 0.04]],
  },
};

// Deterministic hash -> [0, 1)
function seededUnit(seedInt, key) {
  let h = 2166136261 ^ Math.imul(seedInt | 0, 374761393);
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

function pickFromTable(table, u) {
  let acc = 0;
  for (const [type, p] of table) {
    acc += p;
    if (u <= acc) return type;
  }
  return table[0][0];
}

// High-risk corridors eligible for severe weather road closure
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
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'central_valley';
  // Sierra Nevada mountain corridor (east of Auburn/Placerville, north of Yosemite)
  if (lat >= 38.55 && lng >= -120.95) return 'sierra';
  // Mountain Passes & Desert (Mojave, Cajon, Banning, Imperial)
  if (lat <= 35.20 && lng >= -117.35) return 'desert_passes';
  if (lat > 35.20 && lat <= 37.40 && lng >= -118.40) return 'desert_passes';
  // Southern Coast / LA / LB / SD Basin
  if (lat <= 34.55) return 'socal_basin';
  // Coastal / Bay Area (North Coast, SF/OAK, Central Coast)
  if (lat >= 38.60 && lng <= -122.40) return 'coastal_bay';
  if (lat >= 36.50 && lat < 38.60 && lng <= -122.05) return 'coastal_bay';
  if (lat > 34.55 && lat < 36.50 && lng <= -121.25) return 'coastal_bay';
  // Central Valley (Redding, Chico, SAC, STK, FRS, Bakersfield)
  return 'central_valley';
}

export function getWeatherForRegionAtMin(regionId, simTimeMin) {
  const region = CLIMATE_REGIONS.find((r) => r.id === regionId) || CLIMATE_REGIONS[1];
  const minVal = Math.max(0, Number(simTimeMin) || 0);
  // 3-hour synoptic block for smooth, realistic weather persistence
  const blockIdx = Math.floor(minVal / 180);
  const absDay = Math.floor(minVal / 1440);
  const hourOfDay = Math.floor((minVal % 1440) / 60);
  const cal = calendarFromAbsDay(absDay);
  const season = getSeasonForMonth(cal.monthIdx);

  const table = REGION_PROBS[region.id]?.[season.id] || REGION_PROBS.central_valley.spring;
  const u = seededUnit(blockIdx, `wx_${region.id}`);
  const type = pickFromTable(table, u);
  const def = WEATHER_DEFS[type] || WEATHER_DEFS.clear;

  // Diurnal temperature curve in Fahrenheit (coolest ~5 AM, warmest ~3 PM)
  const [tLo, tHi] = region.tempRangeF[season.id] || [50, 75];
  const diurnal = 0.5 - 0.5 * Math.cos(((hourOfDay - 5) / 24) * Math.PI * 2);
  const dayJitter = (seededUnit(absDay, `tmp_${region.id}`) - 0.5) * 6;
  const stormCool = def.severity === 'none' ? 0 : (def.severity === 'mild' ? -3 : -7);
  const tempF = Math.round(tLo + (tHi - tLo) * diurnal + dayJitter + stormCool);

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

export function getWeatherForecast(simTimeMin, days = 3) {
  const baseAbsDay = Math.max(0, Math.floor((Number(simTimeMin) || 0) / 1440));
  return CLIMATE_REGIONS.map((region) => {
    const daySummaries = [];
    for (let offset = 0; offset < days; offset++) {
      const absDay = baseAbsDay + offset;
      const cal = calendarFromAbsDay(absDay);
      const samples = [
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 6 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 14 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 21 * 60),
      ];
      // Worst condition of the day becomes the headline warning condition
      const worst = samples.reduce((a, b) => (b.speedMult < a.speedMult ? b : a), samples[0]);
      const lowF = Math.min(...samples.map((s) => s.tempF));
      const highF = Math.max(...samples.map((s) => s.tempF));
      daySummaries.push({
        offset,
        label: offset === 0 ? 'Today' : (offset === 1 ? 'Tomorrow' : `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth}`),
        dateLabel: `${cal.weekday}, ${cal.monthName} ${cal.dayOfMonth}`,
        type: worst.type,
        weatherLabel: worst.label,
        icon: worst.icon,
        severity: worst.severity,
        speedMult: worst.speedMult,
        lowF,
        highF,
        hasWarning: worst.severity === 'high' || worst.severity === 'severe',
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
    const wx = byRegion.get(regionId) || byRegion.get('central_valley');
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
