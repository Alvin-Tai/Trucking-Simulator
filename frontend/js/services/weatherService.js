/**
 * V6.4.0 California 16-Region Microclimate Weather, Synoptic Fronts & Realistic 72-Hour Forecast Service
 * - 16 California microclimate regions (preserving all 10 legacy IDs + 6 mountain-pass & sub-basin zones)
 * - Single-source-of-truth ray-casting Point-in-Polygon in getRegionForCoord() directly from CLIMATE_REGIONS[].polygon
 * - Deterministic Synoptic Front factor (north / central / south coupled sectors) for coherent storm ridges & Santa Ana winds
 * - Smooth 12-month temperature interpolation (incl. coastal Sept Indian Summer) — no seasonal cliff jumps
 * - Asymmetric minute-smooth diurnal curve (05:00 low, 15:00 peak) with cloud/fog thermal moderation
 * - NOAA/WRCC-calibrated probabilities with time-of-day bias & California 55 mph truck speedMult baseline (V6.3.0)
 * - Deterministic 3-hour front persistence (avoids Blizzard -> Sunny -> Blizzard flip-flops)
 * - Realistic lead-time forecast uncertainty (Today ~90% accurate / ±2°F -> Day 2 ~58% / ±6°F)
 * - Feeds live weather_speed_mult & weather_closed directly into roadGraphService Dijkstra routing & ETA
 */

import { calendarFromAbsDay } from './clockService.js';
import { getSeasonForMonth } from './seasonService.js';

export const WEATHER_TICK_MINUTES = 30;

// V7.2.2: Seamless, mutually exclusive California Voronoi partition clipped to mainland state border (0% overlap, 100% coverage).
export const CLIMATE_REGIONS = [
  // --- Compact Mountain Passes & Sub-Basins (checked first in Point-in-Polygon) ---
  {
    id: 'shasta_siskiyou',
    name: 'Shasta / Siskiyou Passes',
    corridors: 'I-5 North (Mt. Shasta / Yreka / OR Border)',
    sector: 'north',
    center: [41.582, -122.143],
    polygon: [
      [40.867, -122.823], [41.664, -124.130], [41.718, -124.147], [41.783, -124.256],
      [41.998, -124.212], [41.995, -119.999], [41.522, -119.999],
    ],
    monthlyTempF: [
      [25, 44], [27, 48], [30, 52], [35, 59], [41, 68], [48, 77],
      [53, 86], [51, 85], [45, 78], [37, 65], [29, 51], [25, 43],
    ],
    tempRangeF: { winter: [26, 45], spring: [35, 60], summer: [51, 83], fall: [37, 65] },
  },
  {
    id: 'east_bay_altamont',
    name: 'East Bay / Altamont Pass',
    corridors: 'I-580 Altamont Pass, I-680, Livermore',
    sector: 'central',
    center: [37.537, -121.712],
    polygon: [
      [38.227, -121.296], [36.740, -121.442], [36.647, -121.837], [36.683, -121.814],
      [36.804, -121.788], [36.932, -121.862], [36.978, -121.930], [36.956, -122.106],
      [36.960, -122.111], [38.270, -122.048],
    ],
    monthlyTempF: [
      [38, 56], [41, 60], [43, 64], [46, 70], [50, 77], [55, 84],
      [58, 89], [57, 88], [55, 85], [49, 75], [42, 63], [38, 55],
    ],
    tempRangeF: { winter: [39, 57], spring: [46, 70], summer: [57, 87], fall: [49, 74] },
  },
  {
    id: 'grapevine_tehachapi',
    name: 'Grapevine / Tehachapi Passes',
    corridors: 'I-5 Tejon Pass (4,144 ft), CA-58 Tehachapi',
    sector: 'south',
    center: [35.182, -118.599],
    polygon: [
      [36.378, -117.200], [35.487, -117.200], [34.937, -117.537], [34.234, -118.301],
      [34.021, -118.870], [34.100, -119.130], [34.267, -119.279], [34.413, -119.559],
      [34.409, -119.874], [34.473, -120.141], [34.451, -120.436], [35.339, -119.921],
      [36.344, -117.915],
    ],
    monthlyTempF: [
      [29, 48], [31, 51], [34, 55], [39, 61], [45, 70], [52, 79],
      [58, 86], [57, 85], [52, 79], [43, 68], [35, 56], [29, 47],
    ],
    tempRangeF: { winter: [30, 49], spring: [39, 62], summer: [56, 83], fall: [43, 68] },
  },
  {
    id: 'cajon_banning',
    name: 'Cajon / Banning Passes',
    corridors: 'I-15 Cajon Pass, I-10 San Gorgonio / Banning',
    sector: 'south',
    center: [33.780, -116.151],
    polygon: [
      [34.937, -117.537], [35.487, -117.200], [33.143, -114.695], [33.088, -114.707],
      [33.018, -114.562], [32.939, -114.478], [32.757, -114.527], [32.616, -116.175],
      [32.827, -116.376],
    ],
    monthlyTempF: [
      [34, 56], [36, 59], [39, 63], [43, 69], [49, 77], [56, 86],
      [62, 92], [61, 91], [56, 86], [48, 75], [39, 64], [34, 56],
    ],
    tempRangeF: { winter: [35, 57], spring: [44, 70], summer: [60, 90], fall: [48, 75] },
  },
  {
    id: 'inland_empire',
    name: 'Inland Empire Basin',
    corridors: 'I-10, I-15, SR-60, SR-91 (Ontario / Riverside)',
    sector: 'south',
    center: [33.999, -117.404],
    polygon: [
      [34.234, -118.301], [34.937, -117.537], [32.827, -116.376],
    ],
    monthlyTempF: [
      [42, 67], [44, 69], [47, 72], [50, 76], [55, 81], [60, 88],
      [64, 95], [64, 96], [61, 92], [54, 83], [46, 74], [41, 67],
    ],
    tempRangeF: { winter: [42, 68], spring: [51, 76], summer: [63, 93], fall: [54, 83] },
  },
  {
    id: 'san_joaquin_north',
    name: 'Northern San Joaquin Valley',
    corridors: 'I-5, SR-99 (Stockton / Modesto / Merced)',
    sector: 'central',
    center: [37.621, -120.692],
    polygon: [
      [36.740, -121.442], [38.227, -121.296], [38.486, -120.627], [38.359, -119.950],
      [37.243, -119.950], [36.722, -120.915],
    ],
    monthlyTempF: [
      [38, 55], [41, 61], [45, 67], [48, 74], [54, 83], [60, 91],
      [64, 97], [62, 95], [58, 89], [50, 78], [42, 65], [37, 54],
    ],
    tempRangeF: { winter: [39, 57], spring: [49, 75], summer: [62, 94], fall: [50, 77] },
  },

  // --- Core 10 California Microclimate Regions (all legacy IDs preserved) ---
  {
    id: 'north_coast',
    name: 'North Coast',
    corridors: 'US-101 North, SR-299',
    sector: 'north',
    center: [40.269, -123.505],
    polygon: [
      [38.915, -123.504], [38.871, -123.666], [38.917, -123.725], [39.031, -123.690],
      [39.344, -123.822], [39.553, -123.766], [39.832, -123.852], [40.104, -124.111],
      [40.261, -124.363], [40.438, -124.410], [41.028, -124.112], [41.130, -124.165],
      [41.465, -124.066], [41.664, -124.130], [40.867, -122.823], [39.486, -122.751],
    ],
    monthlyTempF: [
      [41, 55], [42, 56], [43, 57], [44, 59], [48, 62], [51, 65],
      [53, 66], [53, 67], [51, 68], [48, 64], [44, 59], [41, 55],
    ],
    tempRangeF: { winter: [41, 55], spring: [45, 59], summer: [52, 66], fall: [48, 64] },
  },
  {
    id: 'north_interior',
    name: 'North Interior / Redding',
    corridors: 'I-5 North (Redding / Red Bluff)',
    sector: 'north',
    center: [40.518, -121.581],
    polygon: [
      [39.486, -122.751], [40.867, -122.823], [41.522, -119.999], [41.060, -120.000],
      [39.681, -121.486],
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
    sector: 'north',
    center: [39.519, -120.476],
    polygon: [
      [39.681, -121.486], [41.060, -120.000], [39.000, -120.001], [38.626, -119.476],
      [38.359, -119.950], [38.486, -120.627],
    ],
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
    sector: 'central',
    center: [38.089, -122.602],
    polygon: [
      [38.915, -123.504], [38.270, -122.048], [36.960, -122.111], [37.196, -122.405],
      [37.359, -122.401], [37.521, -122.517], [37.781, -122.514], [37.806, -122.398],
      [37.606, -122.379], [37.508, -122.111], [37.668, -122.163], [37.784, -122.331],
      [37.893, -122.310], [37.963, -122.430], [38.023, -122.284], [38.074, -122.273],
      [38.150, -122.396], [38.112, -122.490], [38.019, -122.498], [37.985, -122.448],
      [37.929, -122.503], [37.881, -122.438], [37.822, -122.505], [38.025, -122.882],
      [37.995, -123.024], [38.154, -122.949], [38.268, -122.977], [38.302, -123.064],
      [38.450, -123.129], [38.871, -123.666],
    ],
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
    sector: 'north',
    center: [38.921, -121.973],
    polygon: [
      [39.486, -122.751], [39.681, -121.486], [38.486, -120.627], [38.227, -121.296],
      [38.270, -122.048], [38.915, -123.504],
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
    sector: 'central',
    center: [35.819, -120.858],
    polygon: [
      [35.339, -119.921], [34.451, -120.436], [34.448, -120.471], [34.523, -120.511],
      [34.566, -120.638], [34.705, -120.600], [34.858, -120.610], [34.904, -120.671],
      [35.140, -120.644], [35.206, -120.856], [35.248, -120.897], [35.430, -120.885],
      [35.461, -121.003], [35.635, -121.167], [35.674, -121.285], [36.000, -121.503],
      [36.303, -121.888], [36.560, -121.932], [36.581, -121.979], [36.621, -121.948],
      [36.629, -121.914], [36.611, -121.861], [36.647, -121.837], [36.740, -121.442],
      [36.722, -120.915],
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
    corridors: 'I-5, SR-99 (FRS / Visalia / Bakersfield)',
    sector: 'central',
    center: [36.350, -119.587],
    polygon: [
      [35.339, -119.921], [36.722, -120.915], [37.243, -119.950], [36.344, -117.915],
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
    sector: 'central',
    center: [37.349, -118.648],
    polygon: [
      [38.626, -119.476], [37.220, -117.500], [36.684, -116.807], [36.378, -117.200],
      [36.344, -117.915], [37.243, -119.950], [38.359, -119.950],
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
    sector: 'south',
    center: [33.296, -117.380],
    polygon: [
      [34.234, -118.301], [32.827, -116.376], [32.616, -116.175], [32.534, -117.125],
      [32.672, -117.169], [32.669, -117.246], [33.093, -117.315], [33.296, -117.470],
      [33.753, -118.133], [33.704, -118.259], [33.742, -118.411], [33.841, -118.392],
      [34.028, -118.519], [34.001, -118.805], [34.021, -118.870],
    ],
    monthlyTempF: [
      [48, 66], [49, 67], [51, 68], [54, 70], [57, 72], [60, 75],
      [64, 80], [65, 82], [64, 82], [59, 77], [52, 71], [48, 66],
    ],
    tempRangeF: { winter: [48, 66], spring: [54, 70], summer: [63, 79], fall: [58, 77] },
  },
  {
    id: 'desert_passes',
    name: 'Mojave / Low Desert',
    corridors: 'I-15 (Barstow / Baker), I-40, I-10 (Coachella), I-8',
    sector: 'south',
    center: [35.010, -115.755],
    polygon: [
      [35.487, -117.200], [36.378, -117.200], [36.684, -116.807], [35.002, -114.633],
      [34.873, -114.634], [34.711, -114.471], [34.458, -114.387], [34.349, -114.177],
      [34.266, -114.134], [34.087, -114.434], [33.935, -114.535], [33.552, -114.525],
      [33.417, -114.643], [33.405, -114.725], [33.302, -114.731], [33.258, -114.672],
      [33.143, -114.695],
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
  shasta_siskiyou: {
    winter: [['clear', 0.28], ['partly_cloudy', 0.24], ['snow', 0.18], ['light_rain', 0.14], ['high_wind', 0.08], ['light_fog', 0.05], ['blizzard', 0.03]],
    spring: [['clear', 0.40], ['partly_cloudy', 0.28], ['light_rain', 0.15], ['snow', 0.06], ['breezy', 0.11]],
    summer: [['clear', 0.72], ['partly_cloudy', 0.18], ['breezy', 0.10]],
    fall:   [['clear', 0.56], ['partly_cloudy', 0.24], ['light_rain', 0.10], ['breezy', 0.07], ['snow', 0.03]],
  },
  north_interior: {
    winter: [['clear', 0.28], ['partly_cloudy', 0.26], ['light_rain', 0.24], ['heavy_rain', 0.10], ['light_fog', 0.08], ['snow', 0.04]],
    spring: [['clear', 0.46], ['partly_cloudy', 0.26], ['light_rain', 0.14], ['breezy', 0.10], ['heavy_rain', 0.04]],
    summer: [['clear', 0.78], ['partly_cloudy', 0.15], ['breezy', 0.07]],
    fall:   [['clear', 0.62], ['partly_cloudy', 0.22], ['light_rain', 0.10], ['breezy', 0.06]],
  },
  sierra_north: {
    winter: [['clear', 0.28], ['partly_cloudy', 0.26], ['snow', 0.20], ['high_wind', 0.12], ['light_fog', 0.10], ['blizzard', 0.04]],
    spring: [['clear', 0.44], ['partly_cloudy', 0.26], ['snow', 0.11], ['light_rain', 0.10], ['breezy', 0.09]],
    summer: [['clear', 0.74], ['partly_cloudy', 0.18], ['breezy', 0.08]],
    fall:   [['clear', 0.58], ['partly_cloudy', 0.22], ['breezy', 0.10], ['light_rain', 0.06], ['snow', 0.04]],
  },
  bay_area: {
    winter: [['clear', 0.34], ['partly_cloudy', 0.26], ['light_rain', 0.20], ['heavy_rain', 0.07], ['light_fog', 0.09], ['breezy', 0.04]],
    spring: [['clear', 0.48], ['partly_cloudy', 0.26], ['breezy', 0.12], ['light_fog', 0.10], ['light_rain', 0.04]],
    summer: [['clear', 0.48], ['partly_cloudy', 0.26], ['light_fog', 0.16], ['breezy', 0.10]],
    fall:   [['clear', 0.52], ['partly_cloudy', 0.24], ['light_fog', 0.09], ['breezy', 0.09], ['light_rain', 0.06]],
  },
  east_bay_altamont: {
    winter: [['clear', 0.36], ['partly_cloudy', 0.24], ['light_rain', 0.16], ['breezy', 0.12], ['high_wind', 0.06], ['light_fog', 0.06]],
    spring: [['clear', 0.50], ['partly_cloudy', 0.22], ['breezy', 0.16], ['high_wind', 0.08], ['light_rain', 0.04]],
    summer: [['clear', 0.62], ['partly_cloudy', 0.16], ['breezy', 0.14], ['high_wind', 0.08]],
    fall:   [['clear', 0.56], ['partly_cloudy', 0.20], ['breezy', 0.14], ['high_wind', 0.06], ['light_rain', 0.04]],
  },
  sac_valley: {
    winter: [['clear', 0.34], ['partly_cloudy', 0.26], ['light_fog', 0.12], ['tule_fog', 0.07], ['light_rain', 0.16], ['heavy_rain', 0.05]],
    spring: [['clear', 0.58], ['partly_cloudy', 0.24], ['breezy', 0.09], ['light_rain', 0.06], ['light_fog', 0.03]],
    summer: [['clear', 0.84], ['partly_cloudy', 0.11], ['breezy', 0.05]],
    fall:   [['clear', 0.62], ['partly_cloudy', 0.22], ['light_fog', 0.07], ['breezy', 0.05], ['light_rain', 0.04]],
  },
  san_joaquin_north: {
    winter: [['clear', 0.33], ['partly_cloudy', 0.25], ['light_fog', 0.12], ['tule_fog', 0.08], ['light_rain', 0.17], ['heavy_rain', 0.05]],
    spring: [['clear', 0.60], ['partly_cloudy', 0.24], ['breezy', 0.08], ['light_rain', 0.06], ['light_fog', 0.02]],
    summer: [['clear', 0.86], ['partly_cloudy', 0.09], ['breezy', 0.05]],
    fall:   [['clear', 0.64], ['partly_cloudy', 0.20], ['light_fog', 0.07], ['breezy', 0.05], ['light_rain', 0.04]],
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
    summer: [['clear', 0.88], ['partly_cloudy', 0.08], ['breezy', 0.04]],
    fall:   [['clear', 0.64], ['partly_cloudy', 0.20], ['light_fog', 0.07], ['breezy', 0.06], ['light_rain', 0.03]],
  },
  sierra_south: {
    winter: [['clear', 0.32], ['partly_cloudy', 0.25], ['snow', 0.18], ['high_wind', 0.12], ['light_fog', 0.10], ['blizzard', 0.03]],
    spring: [['clear', 0.48], ['partly_cloudy', 0.24], ['snow', 0.09], ['light_rain', 0.09], ['breezy', 0.10]],
    summer: [['clear', 0.78], ['partly_cloudy', 0.14], ['breezy', 0.08]],
    fall:   [['clear', 0.60], ['partly_cloudy', 0.20], ['breezy', 0.10], ['light_rain', 0.06], ['snow', 0.04]],
  },
  grapevine_tehachapi: {
    winter: [['clear', 0.36], ['partly_cloudy', 0.22], ['high_wind', 0.14], ['snow', 0.11], ['light_rain', 0.10], ['light_fog', 0.05], ['blizzard', 0.02]],
    spring: [['clear', 0.52], ['partly_cloudy', 0.20], ['breezy', 0.12], ['high_wind', 0.10], ['light_rain', 0.06]],
    summer: [['clear', 0.76], ['partly_cloudy', 0.12], ['breezy', 0.08], ['high_wind', 0.04]],
    fall:   [['clear', 0.60], ['partly_cloudy', 0.18], ['breezy', 0.10], ['high_wind', 0.08], ['light_rain', 0.04]],
  },
  socal_coast: {
    winter: [['clear', 0.52], ['partly_cloudy', 0.24], ['light_rain', 0.13], ['heavy_rain', 0.04], ['light_fog', 0.04], ['breezy', 0.03]],
    spring: [['clear', 0.58], ['partly_cloudy', 0.26], ['breezy', 0.08], ['light_fog', 0.05], ['light_rain', 0.03]],
    summer: [['clear', 0.74], ['partly_cloudy', 0.16], ['light_fog', 0.06], ['breezy', 0.04]],
    fall:   [['clear', 0.68], ['partly_cloudy', 0.18], ['breezy', 0.07], ['high_wind', 0.04], ['light_rain', 0.03]],
  },
  inland_empire: {
    winter: [['clear', 0.54], ['partly_cloudy', 0.22], ['light_rain', 0.10], ['breezy', 0.08], ['high_wind', 0.06]],
    spring: [['clear', 0.62], ['partly_cloudy', 0.22], ['breezy', 0.10], ['light_rain', 0.04], ['high_wind', 0.02]],
    summer: [['clear', 0.82], ['partly_cloudy', 0.11], ['breezy', 0.05], ['high_wind', 0.02]],
    fall:   [['clear', 0.66], ['partly_cloudy', 0.16], ['breezy', 0.09], ['high_wind', 0.07], ['light_rain', 0.02]],
  },
  cajon_banning: {
    winter: [['clear', 0.42], ['partly_cloudy', 0.20], ['high_wind', 0.16], ['breezy', 0.10], ['light_rain', 0.06], ['snow', 0.05], ['blizzard', 0.01]],
    spring: [['clear', 0.50], ['partly_cloudy', 0.18], ['breezy', 0.14], ['high_wind', 0.14], ['light_rain', 0.04]],
    summer: [['clear', 0.66], ['partly_cloudy', 0.12], ['breezy', 0.12], ['high_wind', 0.08], ['dust_storm', 0.02]],
    fall:   [['clear', 0.54], ['partly_cloudy', 0.16], ['breezy', 0.12], ['high_wind', 0.14], ['dust_storm', 0.04]],
  },
  desert_passes: {
    winter: [['clear', 0.56], ['partly_cloudy', 0.22], ['breezy', 0.10], ['high_wind', 0.08], ['light_rain', 0.04]],
    spring: [['clear', 0.60], ['partly_cloudy', 0.18], ['breezy', 0.11], ['high_wind', 0.08], ['dust_storm', 0.03]],
    summer: [['clear', 0.68], ['partly_cloudy', 0.13], ['breezy', 0.08], ['high_wind', 0.065], ['dust_storm', 0.04], ['flash_flood', 0.005]],
    fall:   [['clear', 0.62], ['partly_cloudy', 0.17], ['breezy', 0.10], ['high_wind', 0.08], ['dust_storm', 0.03]],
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
 * Deterministic Synoptic Front Factor for macro California sectors ('north' | 'central' | 'south').
 * Groups 6-hour blocks into coherent storm fronts / high-pressure ridges / offshore Santa Ana winds
 * so adjacent regions shift together realistically instead of rolling completely independently.
 */
export function getSynopticFrontFactor(simTimeMin, sector = 'central') {
  const minVal = Math.max(0, Number(simTimeMin) || 0);
  const frontBlock = Math.floor(minVal / 360); // 6-hour synoptic window
  const absDay = Math.floor(minVal / 1440);
  const season = getSeasonForMonth(calendarFromAbsDay(absDay).monthIdx).id;

  const baseSignal = seededUnit(frontBlock, 'ca_synoptic_base');
  const secOffset = (seededUnit(frontBlock, `ca_syn_${sector}`) - 0.5) * 0.28;
  const val = Math.max(0, Math.min(1, baseSignal + secOffset));

  // Storm/wet fronts are more frequent in winter/spring; Santa Ana wind spikes in fall/winter SoCal
  const stormThresh = season === 'winter' ? 0.30 : (season === 'spring' ? 0.18 : (season === 'fall' ? 0.12 : 0.04));
  const ridgeThresh = 0.72;
  const santaAnaReady = (sector === 'south' && (season === 'fall' || season === 'winter'));

  if (val < stormThresh) {
    return { regime: 'storm', wetMult: 1.85, windMult: 1.45, clearMult: 0.45, tempOffsetF: -3 };
  }
  if (santaAnaReady && val > 0.86) {
    return { regime: 'santa_ana', wetMult: 0.25, windMult: 2.35, clearMult: 1.35, tempOffsetF: 4 };
  }
  if (val > ridgeThresh) {
    return { regime: 'ridge', wetMult: 0.45, windMult: 0.75, clearMult: 1.40, tempOffsetF: 3 };
  }
  return { regime: 'neutral', wetMult: 1.0, windMult: 1.0, clearMult: 1.0, tempOffsetF: 0 };
}

/**
 * Apply realistic time-of-day probability weights + synoptic sector coupling:
 * - Fog / Tule Fog peaks late night through mid-morning (22:00–10:00)
 * - Desert flash floods & dust storms peak during afternoon heating (13:00–20:00)
 */
function applyContextWeights(baseTable, hourOfDay, front) {
  const isFogWindow = hourOfDay >= 22 || hourOfDay < 10;
  const isAfternoon = hourOfDay >= 13 && hourOfDay <= 20;
  const weighted = baseTable.map(([type, p]) => {
    let w = p;
    if (type === 'tule_fog') {
      w *= isFogWindow ? 2.1 : (hourOfDay >= 12 && hourOfDay <= 18 ? 0.15 : 0.7);
      if (front.regime === 'storm') w *= 0.65;
    } else if (type === 'light_fog') {
      w *= isFogWindow ? 1.6 : (hourOfDay >= 12 && hourOfDay <= 17 ? 0.35 : 0.85);
    } else if (type === 'flash_flood' || type === 'dust_storm') {
      w *= isAfternoon ? 2.2 : (hourOfDay >= 0 && hourOfDay <= 8 ? 0.2 : 0.8);
      if (type === 'dust_storm') w *= front.windMult;
      else w *= front.wetMult;
    } else if (type === 'light_rain' || type === 'heavy_rain' || type === 'snow' || type === 'blizzard') {
      w *= front.wetMult;
    } else if (type === 'breezy' || type === 'high_wind') {
      w *= front.windMult;
    } else if (type === 'clear') {
      w *= front.clearMult;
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
  const front = getSynopticFrontFactor(blockStartMin, region.sector || 'central');
  const baseTable = REGION_PROBS[region.id]?.[season.id] || REGION_PROBS.san_joaquin.spring;
  const table = applyContextWeights(baseTable, hourOfDay, front);
  const u = seededUnit(blockIdx, `wx_${region.id}`);
  return pickFromTable(table, u);
}

/**
 * Deterministic 1-step persistence so fronts stay coherent across adjacent 3-hour blocks
 * (~62% chance to continue the prior block's condition if plausible for the time of day).
 */
function resolveBlockWeatherType(region, blockIdx) {
  const currentRoll = rollRawBlockWeather(region, blockIdx);
  if (blockIdx <= 0) return currentRoll;
  const prevRoll = rollRawBlockWeather(region, blockIdx - 1);
  const hourOfDay = Math.floor(((blockIdx * 180) % 1440) / 60);
  const persistRoll = seededUnit(blockIdx, `persist_${region.id}`);
  if ((prevRoll === 'tule_fog' || prevRoll === 'light_fog') && hourOfDay >= 11 && hourOfDay <= 17) {
    return currentRoll;
  }
  if (persistRoll < 0.62) return prevRoll;
  return currentRoll;
}

function getInterpolatedMonthlyTempRange(region, absDay) {
  const anchors = region.monthlyTempF;
  if (!Array.isArray(anchors) || anchors.length !== 12) {
    return region.tempRangeF.spring || [50, 75];
  }
  const cal = calendarFromAbsDay(absDay);
  const m = cal.monthIdx;
  const dom = cal.dayOfMonth || 15;
  const monthPos = dom / 30.4;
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

function getDiurnalFactor(minOfDay) {
  const h = (((Number(minOfDay) || 0) % 1440) + 1440) % 1440 / 60;
  if (h >= 5 && h <= 15) {
    const x = (h - 5) / 10;
    return 0.5 - 0.5 * Math.cos(x * Math.PI);
  }
  const x = h > 15 ? (h - 15) / 14 : (h + 9) / 14;
  return 0.5 + 0.5 * Math.cos(x * Math.PI);
}

function isSevereClosureEligible(edge, weatherType) {
  if (!edge) return false;
  if (weatherType === 'blizzard') {
    return (
      edge.highway === 'I-80' ||
      edge.highway === 'US-50' ||
      edge.highway === 'I-5' ||
      edge.highway === 'CA-58' ||
      edge.highway === 'I-15'
    ) && edge.area_type === 'rural';
  }
  if (weatherType === 'flash_flood') {
    return (edge.highway === 'I-15' || edge.highway === 'I-10' || edge.highway === 'I-8') && edge.area_type === 'rural';
  }
  return false;
}

/**
 * Standard ray-casting point-in-polygon check against [lat, lng] rings.
 */
function pointInPolygon(lat, lng, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const yi = polygon[i][0];
    const xi = polygon[i][1];
    const yj = polygon[j][0];
    const xj = polygon[j][1];
    const intersect = ((yi > lat) !== (yj > lat))
      && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Single-source-of-truth coordinate-to-region resolver using CLIMATE_REGIONS[].polygon.
 * Falls back to the nearest region center if a coordinate sits slightly outside border polygons.
 */
export function getRegionForCoord(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'san_joaquin';
  for (const r of CLIMATE_REGIONS) {
    if (pointInPolygon(lat, lng, r.polygon)) return r.id;
  }
  let bestId = 'san_joaquin';
  let bestDist2 = Infinity;
  for (const r of CLIMATE_REGIONS) {
    const [cy, cx] = r.center;
    const d2 = (lat - cy) ** 2 + (lng - cx) ** 2;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestId = r.id;
    }
  }
  return bestId;
}

export function getWeatherForRegionAtMin(regionId, simTimeMin) {
  const region = CLIMATE_REGIONS.find((r) => r.id === regionId) || CLIMATE_REGIONS.find((r) => r.id === 'san_joaquin');
  const minVal = Math.max(0, Number(simTimeMin) || 0);
  const blockIdx = Math.floor(minVal / 180);
  const absDay = Math.floor(minVal / 1440);
  const minOfDay = minVal % 1440;
  const cal = calendarFromAbsDay(absDay);
  const season = getSeasonForMonth(cal.monthIdx);
  const front = getSynopticFrontFactor(minVal, region.sector || 'central');

  const type = resolveBlockWeatherType(region, blockIdx);
  const def = WEATHER_DEFS[type] || WEATHER_DEFS.clear;

  let [tLo, tHi] = getInterpolatedMonthlyTempRange(region, absDay);
  tLo += front.tempOffsetF * 0.5;
  tHi += front.tempOffsetF;
  const dayJitter = (seededUnit(absDay, `tmp_${region.id}`) - 0.5) * 6;
  const span = Math.max(6, tHi - tLo);

  if (type === 'tule_fog' || type === 'light_fog' || type === 'light_rain' || type === 'heavy_rain') {
    tLo += span * 0.14;
    tHi -= span * 0.24;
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
    sector: region.sector || 'central',
    synopticRegime: front.regime,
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
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 5 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 10 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 15 * 60),
        getWeatherForRegionAtMin(region.id, absDay * 1440 + 21 * 60),
      ];
      const trueWorst = samples.reduce((a, b) => (b.speedMult < a.speedMult ? b : a), samples[0]);
      const trueLowF = Math.min(...samples.map((s) => s.tempF));
      const trueHighF = Math.max(...samples.map((s) => s.tempF));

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
