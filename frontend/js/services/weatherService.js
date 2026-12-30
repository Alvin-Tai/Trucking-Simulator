/**
 * V6.1.4 California 10-Region Microclimate Weather & 72-Hour Forecast Service
 * - 10 non-overlapping contiguous California regions matching getRegionForCoord() 1-to-1
 * - Seasonally accurate probabilities (Tule Fog, Sierra snow/blizzards, coastal rain, desert dust storms)
 * - High-contrast overlay colors for light OpenStreetMap basemaps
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
    tempRangeF: { winter: [40, 54], spring: [44, 62], summer: [48, 68], fall: [45, 64] },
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
    tempRangeF: { winter: [32, 52], spring: [44, 72], summer: [62, 98], fall: [44, 76] },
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
    tempRangeF: { winter: [16, 36], spring: [28, 52], summer: [46, 76], fall: [30, 56] },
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
    tempRangeF: { winter: [46, 60], spring: [50, 67], summer: [54, 73], fall: [52, 69] },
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
    tempRangeF: { winter: [38, 56], spring: [49, 77], summer: [64, 100], fall: [49, 80] },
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
    tempRangeF: { winter: [45, 62], spring: [48, 67], summer: [54, 74], fall: [50, 71] },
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
    tempRangeF: { winter: [38, 58], spring: [51, 80], summer: [68, 104], fall: [51, 84] },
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
    tempRangeF: { winter: [18, 39], spring: [30, 56], summer: [48, 79], fall: [32, 58] },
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
    tempRangeF: { winter: [49, 67], spring: [54, 73], summer: [64, 88], fall: [56, 78] },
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
    tempRangeF: { winter: [38, 63], spring: [52, 82], summer: [74, 110], fall: [54, 86] },
  },
];

// High-contrast colors so snow, blizzard, and fog are unmistakable on light OSM tiles
export const WEATHER_DEFS = {
  clear:         { label: 'Clear',            icon: '☀️', speedMult: 1.00, severity: 'none',     overlayColor: null,      closesRoad: false },
  partly_cloudy: { label: 'Partly Cloudy',    icon: '⛅', speedMult: 1.00, severity: 'none',     overlayColor: null,      closesRoad: false },
  breezy:        { label: 'Breezy',           icon: '💨', speedMult: 0.90, severity: 'mild',     overlayColor: '#64748b', closesRoad: false },
  light_rain:    { label: 'Light Rain',       icon: '🌦️', speedMult: 0.90, severity: 'mild',     overlayColor: '#38bdf8', closesRoad: false },
  light_fog:     { label: 'Light Fog',        icon: '🌫️', speedMult: 0.78, severity: 'moderate', overlayColor: '#94a3b8', closesRoad: false },
  heavy_rain:    { label: 'Heavy Rain',       icon: '🌧️', speedMult: 0.75, severity: 'moderate', overlayColor: '#0284c7', closesRoad: false },
  high_wind:     { label: 'High Wind',        icon: '🌬️', speedMult: 0.75, severity: 'moderate', overlayColor: '#8b5cf6', closesRoad: false },
  tule_fog:      { label: 'Dense Tule Fog',   icon: '🌁', speedMult: 0.58, severity: 'high',     overlayColor: '#475569', closesRoad: false },
  snow:          { label: 'Snow / Chains',    icon: '🌨️', speedMult: 0.60, severity: 'high',     overlayColor: '#3b82f6', closesRoad: false },
  dust_storm:    { label: 'Dust Storm',       icon: '🏜️', speedMult: 0.55, severity: 'high',     overlayColor: '#d97706', closesRoad: false },
  blizzard:      { label: 'Blizzard',         icon: '❄️', speedMult: 0.00, severity: 'severe',   overlayColor: '#4338ca', closesRoad: true  },
  flash_flood:   { label: 'Flash Flood',      icon: '⛈️', speedMult: 0.00, severity: 'severe',   overlayColor: '#1d4ed8', closesRoad: true  },
};

const REGION_PROBS = {
  north_coast: {
    winter: [['light_rain', 0.30], ['heavy_rain', 0.22], ['partly_cloudy', 0.20], ['light_fog', 0.14], ['clear', 0.14]],
    spring: [['partly_cloudy', 0.30], ['clear', 0.26], ['light_rain', 0.20], ['light_fog', 0.14], ['breezy', 0.10]],
    summer: [['clear', 0.36], ['partly_cloudy', 0.30], ['light_fog', 0.22], ['breezy', 0.12]],
    fall:   [['clear', 0.34], ['partly_cloudy', 0.26], ['light_rain', 0.20], ['light_fog', 0.12], ['breezy', 0.08]],
  },
  north_interior: {
    winter: [['partly_cloudy', 0.24], ['light_rain', 0.24], ['heavy_rain', 0.14], ['snow', 0.14], ['clear', 0.18], ['light_fog', 0.06]],
    spring: [['clear', 0.44], ['partly_cloudy', 0.28], ['light_rain', 0.14], ['breezy', 0.14]],
    summer: [['clear', 0.74], ['partly_cloudy', 0.16], ['breezy', 0.10]],
    fall:   [['clear', 0.50], ['partly_cloudy', 0.24], ['breezy', 0.12], ['light_rain', 0.10], ['snow', 0.04]],
  },
  sierra_north: {
    winter: [['snow', 0.34], ['partly_cloudy', 0.18], ['clear', 0.14], ['blizzard', 0.14], ['high_wind', 0.12], ['light_fog', 0.08]],
    spring: [['clear', 0.32], ['partly_cloudy', 0.26], ['snow', 0.14], ['light_rain', 0.14], ['breezy', 0.10], ['high_wind', 0.04]],
    summer: [['clear', 0.62], ['partly_cloudy', 0.24], ['breezy', 0.10], ['light_rain', 0.04]],
    fall:   [['clear', 0.40], ['partly_cloudy', 0.26], ['snow', 0.12], ['breezy', 0.12], ['light_rain', 0.06], ['high_wind', 0.04]],
  },
  bay_area: {
    winter: [['clear', 0.26], ['partly_cloudy', 0.24], ['light_rain', 0.24], ['heavy_rain', 0.12], ['light_fog', 0.10], ['breezy', 0.04]],
    spring: [['clear', 0.44], ['partly_cloudy', 0.28], ['breezy', 0.12], ['light_fog', 0.10], ['light_rain', 0.06]],
    summer: [['clear', 0.46], ['partly_cloudy', 0.26], ['light_fog', 0.18], ['breezy', 0.10]],
    fall:   [['clear', 0.46], ['partly_cloudy', 0.26], ['light_fog', 0.10], ['breezy', 0.10], ['light_rain', 0.08]],
  },
  sac_valley: {
    winter: [['clear', 0.24], ['partly_cloudy', 0.20], ['light_fog', 0.20], ['tule_fog', 0.16], ['light_rain', 0.14], ['heavy_rain', 0.06]],
    spring: [['clear', 0.52], ['partly_cloudy', 0.26], ['breezy', 0.10], ['light_rain', 0.08], ['light_fog', 0.04]],
    summer: [['clear', 0.78], ['partly_cloudy', 0.14], ['breezy', 0.08]],
    fall:   [['clear', 0.56], ['partly_cloudy', 0.24], ['light_fog', 0.10], ['breezy', 0.06], ['light_rain', 0.04]],
  },
  central_coast: {
    winter: [['clear', 0.34], ['partly_cloudy', 0.26], ['light_rain', 0.18], ['light_fog', 0.10], ['heavy_rain', 0.06], ['breezy', 0.06]],
    spring: [['clear', 0.46], ['partly_cloudy', 0.28], ['breezy', 0.14], ['light_fog', 0.08], ['light_rain', 0.04]],
    summer: [['clear', 0.48], ['partly_cloudy', 0.26], ['light_fog', 0.16], ['breezy', 0.10]],
    fall:   [['clear', 0.50], ['partly_cloudy', 0.26], ['breezy', 0.10], ['light_fog', 0.08], ['light_rain', 0.06]],
  },
  san_joaquin: {
    winter: [['clear', 0.22], ['partly_cloudy', 0.20], ['light_fog', 0.20], ['tule_fog', 0.20], ['light_rain', 0.12], ['heavy_rain', 0.06]],
    spring: [['clear', 0.56], ['partly_cloudy', 0.26], ['breezy', 0.10], ['light_rain', 0.06], ['light_fog', 0.02]],
    summer: [['clear', 0.80], ['partly_cloudy', 0.12], ['breezy', 0.08]],
    fall:   [['clear', 0.60], ['partly_cloudy', 0.22], ['light_fog', 0.08], ['breezy', 0.06], ['light_rain', 0.04]],
  },
  sierra_south: {
    winter: [['snow', 0.30], ['clear', 0.20], ['partly_cloudy', 0.20], ['high_wind', 0.12], ['blizzard', 0.10], ['light_fog', 0.08]],
    spring: [['clear', 0.36], ['partly_cloudy', 0.28], ['breezy', 0.14], ['snow', 0.10], ['light_rain', 0.08], ['high_wind', 0.04]],
    summer: [['clear', 0.64], ['partly_cloudy', 0.22], ['breezy', 0.10], ['light_rain', 0.04]],
    fall:   [['clear', 0.44], ['partly_cloudy', 0.26], ['breezy', 0.12], ['snow', 0.10], ['high_wind', 0.04], ['light_rain', 0.04]],
  },
  socal_coast: {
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
  const hourOfDay = Math.floor((minVal % 1440) / 60);
  const cal = calendarFromAbsDay(absDay);
  const season = getSeasonForMonth(cal.monthIdx);

  const table = REGION_PROBS[region.id]?.[season.id] || REGION_PROBS.san_joaquin.spring;
  const u = seededUnit(blockIdx, `wx_${region.id}`);
  const type = pickFromTable(table, u);
  const def = WEATHER_DEFS[type] || WEATHER_DEFS.clear;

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
