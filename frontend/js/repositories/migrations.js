import { createInitialDriverForTractor, createDriverRecord, formatDefaultDriverCode, DRIVER_BOARD_REFRESH_MIN } from '../services/driverService.js';
/**
 * Non-destructive schema migration & backfill pipeline for saved game state.
 */

const SCHEMA_MIGRATIONS = [
  [2, '002_seed_ca_terminals'],
  [3, '003_time_scheduling_fields'],
  [4, '004_dock_penalty_fields'],
  [5, '005_day_cab_hotel_tier'],
  [6, '006_day_cab_return_home'],
  [7, '007_drop_300mi_and_short_recovery'],
  [8, '008_maintenance_module'],
  [9, '009_tanker_and_liquid_settings'],
  [10, '010_wash_module_and_tank_clean_status'],
  [11, '011_parts_inventory_and_side_skirts'],
  [12, '012_reefer_trailers_and_tru_config'],
  [13, '013_reefer_operations_and_temp_modes'],
  [14, '014_sim_clock_and_active_dispatches'],
  [15, '015_timed_tank_washout'],
  [16, '016_timed_exterior_wash'],
  [17, '017_time_windows_and_pre_trip'],
  [18, '018_post_trip_inspection'],
  [19, '019_odometer_pm_and_tru_hours'],
  [20, '020_declared_value_and_calendar_clock'],
  [21, '021_load_board_pool']
];

const SETTINGS_DEFAULTS_FALLBACK = [
  ['day_cab_return_home_threshold_miles', 150],
  ['day_cab_short_recovery_miles', 100],
  ['day_cab_short_recovery_rate_usd_per_mile', 2.0],
  ['day_cab_hotel_fee_usd', 150],
  ['late_penalty_usd_per_order', 300],
  ['missed_pickup_penalty_usd_per_order', 200],
  ['base_dock_minutes', 15],
  ['minutes_per_pallet', 2]
];

const POSITIVE_SETTINGS_DEFAULTS = [
  ['avg_speed_mph', 45],
  ['liquid_pump_rate_gpm', 100]
];

const NON_NEG_SETTINGS_DEFAULTS = [
  ['tank_washout_minutes', 120],
  ['tank_washout_cost_usd', 250],
  ['tractor_wash_minutes', 30],
  ['tractor_wash_cost_usd', 52],
  ['trailer_wash_minutes', 25],
  ['trailer_wash_cost_usd', 35],
  ['pre_trip_minutes', 15],
  ['post_trip_minutes', 15],
  ['tractor_pm_warn_miles', 25000],
  ['tractor_pm_overdue_miles', 30000],
  ['tractor_pm_minutes', 180],
  ['tractor_pm_cost_usd', 450],
  ['trailer_pm_warn_miles', 30000],
  ['trailer_pm_overdue_miles', 40000],
  ['trailer_pm_minutes', 120],
  ['trailer_pm_cost_usd', 250],
  ['tru_pm_warn_hours', 1500],
  ['tru_pm_overdue_hours', 2000],
  ['tru_pm_minutes', 120],
  ['tru_pm_cost_usd', 350],
  ['tanker_rate_per_lb_mile', 0.000155],
  ['reefer_rate_per_lb_mile', 0.000145],
  ['grain_rate_per_lb_mile', 0.000125],
  ['reefer_diesel_price_usd_per_gal', 5.9],
  ['reefer_ambient_fuel_burn_gph', 0.2]
];

export function migrateStateIfNeeded(data, { defaultSettings = {}, catalog = [] } = {}) {
  const now = new Date().toISOString();
  const copy = structuredClone(data);
  if (!copy.schema_version) copy.schema_version = 1;
  const initialSchemaVer = copy.schema_version || 0;
  const isPreV4 = initialSchemaVer < 4;
  const isPreV6 = initialSchemaVer < 6;

  if (!Array.isArray(copy.migrations)) copy.migrations = [];
  if (!Array.isArray(copy.consists)) copy.consists = [];
  if (!Array.isArray(copy.event_logs)) copy.event_logs = [];
  if (!Array.isArray(copy.wash_records)) copy.wash_records = [];
  if (!Array.isArray(copy.parts_inventory)) copy.parts_inventory = [];
  if (!Array.isArray(copy.active_dispatches)) copy.active_dispatches = [];
  if (!Array.isArray(copy.maintenance_records)) copy.maintenance_records = [];

  if (!copy.next_ids) {
    copy.next_ids = {
      unit: (copy.equipment_units?.length || 0) + 1,
      history: (copy.location_history?.length || 0) + 1,
      order: (copy.freight_orders?.length || 0) + 1,
      consist: (copy.consists?.length || 0) + 1,
      plan: (copy.dispatch_history?.length || 0) + 1
    };
  }

  for (const [ver, name] of SCHEMA_MIGRATIONS) {
    if (copy.schema_version < ver) {
      copy.migrations.push({ version: ver, name, applied_at: now });
      copy.schema_version = ver;
    }
  }

  const nowTs = Date.now();
  if (!copy.sim_clock || typeof copy.sim_clock !== 'object') {
    copy.sim_clock = { anchor_sim_min: 0, anchor_real_ts: nowTs, sim_time_min: 0, last_real_ts: nowTs, time_scale: 1, is_paused: false };
  } else {
    if (copy.sim_clock.anchor_sim_min == null) {
      copy.sim_clock.anchor_sim_min = Math.max(0, Number(copy.sim_clock.sim_time_min || 0));
    }
    if (copy.sim_clock.anchor_real_ts == null) {
      copy.sim_clock.anchor_real_ts = Number(copy.sim_clock.last_real_ts || nowTs);
    }
    if (copy.sim_clock.anchor_real_ts > nowTs + 300000) {
      copy.sim_clock.anchor_real_ts = nowTs;
    }
  }

  if (!copy.load_board || typeof copy.load_board !== 'object') {
    copy.load_board = { loads: [], next_refill_min: 0, target_size: 15, next_id: 1 };
  }
  if (!Array.isArray(copy.load_board.loads)) copy.load_board.loads = [];
  if (!copy.traffic || typeof copy.traffic !== 'object') {
    copy.traffic = { last_tick_min: null, states: {} };
  }
  if (!copy.traffic.states || typeof copy.traffic.states !== 'object') copy.traffic.states = {};
  if (!copy.roadwork || typeof copy.roadwork !== 'object') {
    copy.roadwork = { last_tick_min: null, events: [] };
  }
  if (!Array.isArray(copy.roadwork.events)) copy.roadwork.events = [];

  if (Array.isArray(copy.freight_orders)) {
    for (const ord of copy.freight_orders) {
      if (!Number.isFinite(Number(ord.declared_value_usd))) ord.declared_value_usd = 1000;
      if (!(Number(ord.due_in_hours) > 0)) ord.due_in_hours = 24;
      if (ord.earliest_pickup_min === undefined) ord.earliest_pickup_min = null;
      if (ord.service_minutes == null) ord.service_minutes = 0;
    }
  }

  if (!copy.settings) copy.settings = structuredClone(defaultSettings);
  delete copy.settings.day_cab_max_miles;

  for (const [key, fb] of POSITIVE_SETTINGS_DEFAULTS) {
    if (!(copy.settings[key] > 0)) copy.settings[key] = defaultSettings?.[key] ?? fb;
  }
  if (!(copy.settings.day_cab_hard_max_miles > 0) || (isPreV6 && copy.settings.day_cab_hard_max_miles === 420)) {
    copy.settings.day_cab_hard_max_miles = defaultSettings?.day_cab_hard_max_miles || 450;
  }
  for (const [key, fb] of SETTINGS_DEFAULTS_FALLBACK) {
    if (copy.settings[key] == null) copy.settings[key] = defaultSettings?.[key] ?? fb;
  }
  for (const [key, fb] of NON_NEG_SETTINGS_DEFAULTS) {
    if (!(copy.settings[key] >= 0) || copy.settings[key] == null) {
      copy.settings[key] = defaultSettings?.[key] ?? fb;
    }
  }
  if (copy.settings.default_service_minutes == null) copy.settings.default_service_minutes = 0;
  if (copy.settings.drop_hook_minutes == null || (isPreV4 && copy.settings.drop_hook_minutes === 0)) {
    copy.settings.drop_hook_minutes = defaultSettings?.drop_hook_minutes ?? 15;
  }
  copy.settings.enable_hos = true; // V7.0.1: HOS is mandatory and cannot be disabled

  if (Array.isArray(copy.equipment_units)) {
    for (const u of copy.equipment_units) {
      const snap = u.purchase_snapshot || {};
      const catModel = catalog.find((m) => m.model_code === u.model_code);
      const cat = catModel?.specs || {};
      if (catModel?.model_name && u.model_name !== catModel.model_name) {
        u.model_name = catModel.model_name;
      }
      if (isPreV4 && u.category === 'tractor' && catModel?.specs?.mpg != null) {
        u.mpg = catModel.specs.mpg;
      }
      if (!Number.isFinite(Number(u.odometer_miles))) u.odometer_miles = 0;
      if (!Number.isFinite(Number(u.last_pm_miles))) u.last_pm_miles = 0;
      if (u.trailer_type === 'Reefer') {
        if (!Number.isFinite(Number(u.tru_engine_hours))) u.tru_engine_hours = Number(u.reefer_engine_hours || 0) || 0;
        if (!Number.isFinite(Number(u.last_tru_pm_hours))) u.last_tru_pm_hours = 0;
      }
      if (u.category === 'tractor') {
        if (u.cab_type == null) u.cab_type = catModel?.cab_type ?? null;
        if (u.curb_weight_lbs == null) u.curb_weight_lbs = snap.curb_weight_lbs ?? cat.curb_weight_lbs ?? null;
        if (u.gcwr_lbs == null) u.gcwr_lbs = snap.gcwr_lbs ?? cat.gcwr_lbs ?? 80000;
        if (u.available_at_min == null) u.available_at_min = 0;
        if (u.hos_drive_used_min == null) u.hos_drive_used_min = 0;
        if (u.rest_until_min == null) u.rest_until_min = 0;
      } else if (u.category === 'trailer') {
        if (u.empty_weight_lbs == null) u.empty_weight_lbs = snap.empty_weight_lbs ?? cat.empty_weight_lbs ?? null;
        if (u.trailer_type === 'Tanker' && !u.tank_clean_status) u.tank_clean_status = 'Clean';
        if (u.trailer_type === 'Reefer') {
          if (!(u.max_volume_cuft > 0)) u.max_volume_cuft = snap.volume_cuft ?? cat.volume_cuft ?? 3720;
          if (!(u.max_pallets > 0)) u.max_pallets = snap.max_pallets_48x40 ?? cat.max_pallets_48x40 ?? 26;
        }
      }
    }
  }

  // V7.0.0 (Schema v22): Driver roster, 30-min hiring board, and strict driver-bound HOS
  if (!Array.isArray(copy.drivers)) copy.drivers = [];
  if (!copy.driver_board) {
    copy.driver_board = { last_refresh_min: -DRIVER_BOARD_REFRESH_MIN, next_id: 1, offers: [] };
  }
  if (copy.drivers.length === 0 && Array.isArray(copy.equipment_units)) {
    const tractors = copy.equipment_units.filter((u) => u.category === 'tractor');
    const usedNames = new Set();
    let nextDrvId = 1;
    for (const trk of tractors) {
      copy.drivers.push(createInitialDriverForTractor(trk, nextDrvId++, Math.random, usedNames));
    }
  } else {
    copy.drivers = copy.drivers.map((d, idx) => {
      const drvId = d.id ?? (idx + 1);
      const base = createDriverRecord({
        id: drvId,
        driver_code: d.driver_code || formatDefaultDriverCode(drvId),
        name: d.name,
        gender: d.gender || 'Male',
        type: d.type,
        home_terminal: d.home_terminal,
        current_terminal: d.current_terminal,
        experience_years: d.experience_years,
        driver_cpm: d.driver_cpm,
        assigned_tractor_id: d.assigned_tractor_id,
        hired_at_min: d.hired_at_min
      });
      return {
        ...base,
        ...d,
        hos_cycle_days: Array.isArray(d.hos_cycle_days) && d.hos_cycle_days.length === 8
          ? d.hos_cycle_days
          : base.hos_cycle_days
      };
    });
  }
  if ((Number(copy.schema_version) || 0) < 22) {
    copy.schema_version = 22;
  }

  return copy;
}
