import { findEligibleDriverForTractor, syncDriverRestResets, formatDefaultDriverCode } from '../services/driverService.js';
import { applyJitRepositionBackschedule } from '../services/engine/timing.js';
import { getTerminalQueueWait } from '../services/terminalGateService.js';
import { HOS_MAX_DRIVE_MIN, HOS_MAX_WINDOW_MIN, HOS_CYCLE_LIMIT_MIN, HOS_REST_RESET_MIN, HOS_RESTART_MIN, getCycleUsedMin, rollDriverCycleDays, routeHasAdverseConditions, buildAbsoluteRestStopsForLeg, isShortHaulEligible } from '../services/hosService.js';
import { generateSimulatedVin } from '../services/vinService.js';
import { anchorPlanToSimTime, findNextEventMin, computeAnchoredSimTime, canCancelActiveDispatch } from '../services/clockService.js';
import { syncLoadBoardState, computeLoadMinPhysicalMin } from '../services/loadBoardService.js';
import { migrateStateIfNeeded } from './migrations.js';
import {
  SCHEDULE_PRE_DISPATCH_BUFFER_MIN,
  FILL_IN_MAX_DEADHEAD_MI,
  FILL_IN_BUFFER_MIN,
  hasScheduleConflict,
  addReservedWindow,
  removeReservedWindow,
  computePlanWindow,
} from '../services/scheduleService.js';

const STORAGE_KEY = 'trucking_simulator_v1_state';
const CURRENT_SCHEMA_VERSION = 22;

export class StoreRepository {
  constructor({ terminals, catalog, defaultSettings }) {
    this.terminals = terminals;
    this.catalog = catalog;
    this.defaultSettings = defaultSettings;
    this.state = null;
  }

  load() {
    let saved = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }

    if (!saved) {
      this.state = this.createInitialState();
      this.save();
    } else {
      this.state = this.migrateIfNeeded(saved);
      this.syncClock();
      this.save();
    }
    return this.state;
  }

  createInitialState() {
    const now = new Date().toISOString();
    const tractorModel = this.catalog.find((m) => m.model_code === 'TRAC-INT-9100I-2003-DC') || this.catalog.find((m) => m.category === 'tractor');
    const trailerModel = this.catalog.find((m) => m.category === 'trailer');

    // Provide one starter tractor & one starter dry van at LA HQ so users can immediately test Operations
    const starterUnits = [];
    const starterHistory = [];

    if (tractorModel) {
      const unit = {
        id: 1,
        model_code: tractorModel.model_code,
        category: 'tractor',
        manufacturer: tractorModel.manufacturer,
        model_name: tractorModel.model_name,
        year: tractorModel.year,
        unit_number: 'TRK-001',
        simulated_vin: generateSimulatedVin('tractor', 1),
        is_simulated_vin: true,
        current_terminal: 'LA',
        status: 'Available',
        cab_type: tractorModel.cab_type || null,
        mpg: tractorModel.specs.mpg,
        curb_weight_lbs: tractorModel.specs.curb_weight_lbs || 0,
        gcwr_lbs: tractorModel.specs.gcwr_lbs || 80000,
        // Reserved timing & HOS fields (Phase 2+)
        available_at_min: 0,
        hos_drive_used_min: 0,
        rest_until_min: 0,
        purchase_snapshot: structuredClone(tractorModel.specs),
        acquired_at: now,
        archived_at: null
      };
      starterUnits.push(unit);
      starterHistory.push({
        id: 1,
        equipment_unit_id: unit.id,
        unit_number: unit.unit_number,
        consist_id: null,
        from_terminal: null,
        to_terminal: 'LA',
        reason: 'acquired_hq',
        notes: 'Initial starter tractor placed at Los Angeles HQ',
        changed_at: now
      });
    }

    if (trailerModel) {
      const unit = {
        id: 2,
        model_code: trailerModel.model_code,
        category: 'trailer',
        manufacturer: trailerModel.manufacturer,
        model_name: trailerModel.model_name,
        year: trailerModel.year,
        trailer_type: trailerModel.trailer_type,
        unit_number: 'TRL-001',
        simulated_vin: generateSimulatedVin('trailer', 2),
        is_simulated_vin: true,
        current_terminal: 'LA',
        status: 'Available',
        empty_weight_lbs: trailerModel.specs.empty_weight_lbs || 0,
        max_payload_lbs: trailerModel.specs.max_payload_lbs,
        max_volume_cuft: trailerModel.specs.volume_cuft,
        max_pallets: trailerModel.specs.max_pallets_48x40,
        purchase_snapshot: structuredClone(trailerModel.specs),
        acquired_at: now,
        archived_at: null
      };
      starterUnits.push(unit);
      starterHistory.push({
        id: 2,
        equipment_unit_id: unit.id,
        unit_number: unit.unit_number,
        consist_id: null,
        from_terminal: null,
        to_terminal: 'LA',
        reason: 'acquired_hq',
        notes: 'Initial starter Dry Van placed at Los Angeles HQ',
        changed_at: now
      });
    }

    return {
      schema_version: CURRENT_SCHEMA_VERSION,
      migrations: [
        { version: 1, name: '001_initial_schema', applied_at: now },
        { version: 2, name: '002_seed_ca_terminals', applied_at: now },
        { version: 3, name: '003_time_scheduling_fields', applied_at: now },
        { version: 4, name: '004_dock_penalty_fields', applied_at: now },
        { version: 5, name: '005_day_cab_hotel_tier', applied_at: now },
        { version: 6, name: '006_day_cab_return_home', applied_at: now },
        { version: 7, name: '007_drop_300mi_and_short_recovery', applied_at: now },
        { version: 8, name: '008_maintenance_module', applied_at: now },
        { version: 9, name: '009_tanker_and_liquid_settings', applied_at: now },
        { version: 10, name: '010_wash_module_and_tank_clean_status', applied_at: now },
        { version: 11, name: '011_parts_inventory_and_side_skirts', applied_at: now },
        { version: 12, name: '012_reefer_trailers_and_tru_config', applied_at: now },
        { version: 13, name: '013_reefer_operations_and_temp_modes', applied_at: now },
        { version: 14, name: '014_sim_clock_and_active_dispatches', applied_at: now },
        { version: 15, name: '015_timed_tank_washout', applied_at: now },
        { version: 16, name: '016_timed_exterior_wash', applied_at: now },
        { version: 17, name: '017_time_windows_and_pre_trip', applied_at: now },
        { version: 18, name: '018_post_trip_inspection', applied_at: now },
        { version: 19, name: '019_odometer_pm_and_tru_hours', applied_at: now },
        { version: 20, name: '020_declared_value_and_calendar_clock', applied_at: now },
        { version: 21, name: '021_load_board_pool', applied_at: now }
      ],
      settings: structuredClone(this.defaultSettings),
      equipment_units: starterUnits,
      consists: [],
      location_history: starterHistory,
      freight_orders: [],
      load_board: { loads: [], next_refill_min: 0, target_size: 15, next_id: 1 },
      traffic: { last_tick_min: null, states: {} },
      roadwork: { last_tick_min: null, events: [] },
      dispatch_history: [],
      maintenance_records: [],
      wash_records: [],
      parts_inventory: [],
      sim_clock: {
        anchor_sim_min: 0,
        anchor_real_ts: Date.now(),
        sim_time_min: 0,
        last_real_ts: Date.now(),
        time_scale: 1,
        is_paused: false
      },
      active_dispatches: [],
      next_ids: {
        unit: starterUnits.length + 1,
        history: starterHistory.length + 1,
        order: 1,
        consist: 1,
        plan: 1
      },
      event_logs: [
        { id: 1, level: 'INFO', module: 'init', message: 'Initialized Trucking Simulator V5 store', at: now }
      ]
    };
  }

  migrateIfNeeded(data) {
    return migrateStateIfNeeded(data, {
      defaultSettings: this.defaultSettings,
      catalog: this.catalog
    });
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore quota errors in headless environments
    }
  }

  updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.save();
    return this.state.settings;
  }

  acquireEquipment(model, customUnitNumber = '', options = {}) {
    const id = this.state.next_ids.unit++;
    const unitNumber =
      (customUnitNumber || '').trim() ||
      `${model.category === 'tractor' ? 'TRK' : 'TRL'}-${String(id).padStart(3, '0')}`;

    if (this.state.equipment_units.some((u) => u.unit_number === unitNumber)) {
      throw new Error(`Unit number "${unitNumber}" already exists.`);
    }

    const tru = model.trailer_type === 'Reefer' ? (options?.reeferUnit || null) : null;
    const baseEmptyWeight = Number(model.specs?.empty_weight_lbs || 0);
    const gvwrLbs = Number(model.specs?.gvwr_lbs || 0);
    const truAddedWeight = tru ? Number(tru.specs?.total_added_weight_lbs || 0) : 0;
    const combinedEmptyWeight = tru ? baseEmptyWeight + truAddedWeight : (model.specs.empty_weight_lbs || null);
    const combinedMaxPayload = tru && gvwrLbs > 0 ? Math.max(0, gvwrLbs - combinedEmptyWeight) : (model.specs.max_payload_lbs || null);
    const purchaseSnapshot = structuredClone(model.specs);
    if (tru) {
      purchaseSnapshot.base_empty_weight_lbs = baseEmptyWeight;
      purchaseSnapshot.empty_weight_lbs = combinedEmptyWeight;
      purchaseSnapshot.max_payload_lbs = combinedMaxPayload;
      purchaseSnapshot.base_msrp_usd = Number(model.specs?.msrp_usd || 0);
      purchaseSnapshot.reefer_unit_msrp_usd = Number(tru.specs?.msrp_usd || 0);
      purchaseSnapshot.msrp_usd = purchaseSnapshot.base_msrp_usd + purchaseSnapshot.reefer_unit_msrp_usd;
    }

    const hq = this.state.settings.hq_terminal_code || 'LA';
    const now = new Date().toISOString();
    const unit = {
      id,
      model_code: model.model_code,
      category: model.category,
      manufacturer: model.manufacturer,
      model_name: model.model_name,
      year: model.year,
      cab_type: model.cab_type || null,
      trailer_type: model.trailer_type || null,
      trailer_subtype: model.trailer_subtype || model.specs?.trailer_subtype || null,
      max_volume_gal: model.specs?.volume_gal ?? null,
      tank_clean_status: model.trailer_type === 'Tanker' ? 'Clean' : null,
      ...(tru ? {
        reefer_unit_code: tru.unit_code,
        reefer_unit_brand: tru.manufacturer,
        reefer_unit_model: tru.model_name,
        reefer_unit_label: tru.short_label || `${tru.manufacturer} ${tru.model_name}`,
        reefer_unit_weight_lbs: truAddedWeight,
        reefer_fuel_tank_gal: Number(tru.specs?.fuel_tank_gal || 50),
        reefer_fuel_burn_gph: Number(tru.specs?.avg_fuel_burn_gph || 0.8),
        reefer_engine_hours: 0,
        reefer_unit_snapshot: structuredClone(tru.specs)
      } : {}),
      unit_number: unitNumber,
      simulated_vin: generateSimulatedVin(model.category, id),
      is_simulated_vin: true,
      current_terminal: hq,
      status: 'Available',
      mpg: model.specs.mpg || null,
      curb_weight_lbs: model.specs.curb_weight_lbs || null,
      gcwr_lbs: model.specs.gcwr_lbs || null,
      empty_weight_lbs: combinedEmptyWeight,
      max_payload_lbs: combinedMaxPayload,
      max_volume_cuft: model.specs.volume_cuft || null,
      max_pallets: model.specs.max_pallets_48x40 || null,
      ...(model.category === 'tractor'
        ? { available_at_min: 0, hos_drive_used_min: 0, rest_until_min: 0 }
        : {}),
      purchase_snapshot: purchaseSnapshot,
      acquired_at: now,
      archived_at: null
    };

    this.state.equipment_units.push(unit);
    this.state.location_history.push({
      id: this.state.next_ids.history++,
      equipment_unit_id: unit.id,
      unit_number: unit.unit_number,
      consist_id: null,
      from_terminal: null,
      to_terminal: hq,
      reason: 'acquired_hq',
      notes: `Acquired from Dealer and placed at HQ (${hq})`,
      changed_at: now
    });
    this.save();
    return unit;
  }

  /**
   * Updates an equipment unit's fleet Unit Number at any time from Fleet view.
   * Keeps uniqueness enforced across all units (including archived) to avoid ID confusion.
   */
  updateUnitNumber(unitId, newUnitNumber) {
    const trimmed = String(newUnitNumber || '').trim();
    if (!trimmed) {
      throw new Error('Unit number cannot be empty.');
    }
    const unit = this.state.equipment_units.find((u) => u.id === unitId);
    if (!unit) throw new Error('Equipment unit not found.');
    if (this.state.equipment_units.some((u) => u.id !== unitId && u.unit_number === trimmed)) {
      throw new Error(`Unit number "${trimmed}" is already in use.`);
    }
    const oldNumber = unit.unit_number;
    unit.unit_number = trimmed;
    this.state.event_logs.push({
      id: (this.state.event_logs.length || 0) + 1,
      level: 'INFO',
      module: 'fleet',
      message: `Renamed unit ${oldNumber} -> ${trimmed}`,
      at: new Date().toISOString()
    });
    this.save();
    return unit;
  }

  /**
   * Manual Location Override (allows free override with history logging).
   * Enforces Consist rule: if a unit belongs to an active Consist, all members move together.
   */
  overrideUnitLocation(unitId, toTerminalCode, notes = '') {
    const unit = this.state.equipment_units.find((u) => u.id === unitId);
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status === 'Archived') throw new Error('Cannot move an archived unit.');
    if (!this.terminals.some((t) => t.code === toTerminalCode)) {
      throw new Error(`Invalid terminal code: ${toTerminalCode}`);
    }

    const activeConsist = this.state.consists.find(
      (c) => c.status === 'Active' && c.member_ids.includes(unitId)
    );
    const unitsToMove = activeConsist
      ? this.state.equipment_units.filter((u) => activeConsist.member_ids.includes(u.id))
      : [unit];

    const now = new Date().toISOString();
    for (const u of unitsToMove) {
      if (u.current_terminal === toTerminalCode) continue;
      this.state.location_history.push({
        id: this.state.next_ids.history++,
        equipment_unit_id: u.id,
        unit_number: u.unit_number,
        consist_id: activeConsist ? activeConsist.id : null,
        from_terminal: u.current_terminal,
        to_terminal: toTerminalCode,
        reason: 'manual_override',
        notes: activeConsist
          ? `Moved collectively as part of consist "${activeConsist.name}". ${notes}`.trim()
          : notes || 'Manual location override in Fleet',
        changed_at: now
      });
      u.current_terminal = toTerminalCode;
    }
    this.save();
    return unitsToMove;
  }

  archiveUnit(unitId) {
    const unit = this.state.equipment_units.find((u) => u.id === unitId);
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status === 'Maintenance') {
      throw new Error(`Unit ${unit.unit_number} is currently in Maintenance. Remove it from Maintenance first.`);
    }
    if (unit.status === 'Washing') {
      throw new Error(`Unit ${unit.unit_number} is currently in Wash. Remove it from Wash first.`);
    }
    if (unit.status === 'In Transit') {
      throw new Error(`Unit ${unit.unit_number} is currently In Transit (${unit.active_plan_code || 'active dispatch'}). Wait for completion first.`);
    }
    const activeConsist = this.state.consists.find(
      (c) => c.status === 'Active' && c.member_ids.includes(unitId)
    );
    if (activeConsist) {
      throw new Error(`Unit ${unit.unit_number} belongs to active consist "${activeConsist.name}". Disband consist first.`);
    }
    unit.status = 'Archived';
    unit.archived_at = new Date().toISOString();
    this.save();
    return unit;
  }

  addOrder(orderInput) {
    const id = this.state.next_ids.order++;
    const loadId = (orderInput.load_id || '').trim() || `LD-${String(id).padStart(4, '0')}`;
    if (this.state.freight_orders.some((o) => o.load_id === loadId)) {
      throw new Error(`Load ID "${loadId}" already exists.`);
    }
    if (orderInput.origin_terminal === orderInput.destination_terminal) {
      throw new Error('Origin and destination terminals must be different.');
    }
    const dueInHours = Number(orderInput.due_in_hours ?? 24);
    if (!(dueInHours > 0)) {
      throw new Error('Delivery deadline (hours) must be greater than 0.');
    }
    const order = {
      id,
      load_id: loadId,
      commodity: orderInput.commodity.trim() || 'General Freight',
      required_trailer_type: orderInput.required_trailer_type || 'Dry Van',
      required_trailer_subtype: orderInput.required_trailer_subtype || null,
      temp_mode: orderInput.required_trailer_type === 'Reefer' ? (orderInput.temp_mode || 'Chilled') : null,
      dedicated_only: Boolean(orderInput.dedicated_only),
      volume_gal: orderInput.volume_gal != null ? Number(orderInput.volume_gal) : null,
      weight_lbs: Number(orderInput.weight_lbs),
      volume_cuft: Number(orderInput.volume_cuft),
      pallet_count: Number(orderInput.pallet_count || 0),
      origin_terminal: orderInput.origin_terminal,
      destination_terminal: orderInput.destination_terminal,
      road_distance_miles: Number(orderInput.road_distance_miles),
      rate_per_lb_mile: Number(orderInput.rate_per_lb_mile),
      revenue_usd: Number(orderInput.revenue_usd),
      declared_value_usd: orderInput.declared_value_usd != null && Number.isFinite(Number(orderInput.declared_value_usd)) ? Math.max(0, Number(orderInput.declared_value_usd)) : 1000,
      due_in_hours: dueInHours,
      pickup_at_min: orderInput.pickup_at_min != null ? Number(orderInput.pickup_at_min) : null,
      delivery_due_min: orderInput.delivery_due_min != null ? Number(orderInput.delivery_due_min) : null,
      created_at_sim_min: Number(this.state.sim_clock?.sim_time_min || 0),
      deadline_abs_min: orderInput.delivery_due_min != null ? Number(orderInput.delivery_due_min) : Number(this.state.sim_clock?.sim_time_min || 0) + dueInHours * 60,
      source: orderInput.source || 'manual',
      origin_board_id: orderInput.origin_board_id || null,
      commodity_id: orderInput.commodity_id || null,
      // Reserved time-window fields (Phase 2+)
      earliest_pickup_min: orderInput.earliest_pickup_min ?? null,
      service_minutes: Number(orderInput.service_minutes || 0),
      status: 'Open',
      created_at: new Date().toISOString()
    };
    this.state.freight_orders.push(order);
    this.save();
    return order;
  }

  /**
   * Deletes an Open freight order so users can remove unfeasible/over-capacity orders.
   * Completed orders are preserved for historical dispatch audit integrity.
   */
  updateOrderLoadId(orderId, newLoadId) {
    const order = this.state.freight_orders.find((o) => o.id === Number(orderId));
    if (!order) throw new Error('Order not found.');
    if (order.status !== 'Open') {
      throw new Error(`Cannot rename order ${order.load_id} with status "${order.status}". Only Open orders can be renamed.`);
    }
    const clean = String(newLoadId || '').trim();
    if (!clean) throw new Error('Load ID cannot be empty.');
    if (clean === order.load_id) return order;
    if (this.state.freight_orders.some((o) => o.id !== order.id && o.load_id === clean)) {
      throw new Error(`Load ID "${clean}" already exists.`);
    }
    order.load_id = clean;
    this.save();
    return order;
  }

  deleteOrder(orderId, nowTs = Date.now(), rng = Math.random) {
    const idx = this.state.freight_orders.findIndex((o) => o.id === orderId);
    if (idx === -1) throw new Error('Order not found.');
    const order = this.state.freight_orders[idx];
    if (order.status !== 'Open') {
      throw new Error(`Cannot delete order ${order.load_id} with status "${order.status}". Only Open orders can be removed.`);
    }
    this.state.freight_orders.splice(idx, 1);

    let returnedToBoard = false;
    let returnReason = null;
    let returnedBoardId = null;

    if (order.source === 'load_board') {
      const { sim_time_min } = this.syncClock(nowTs);
      const earliestPickup = Number(order.earliest_pickup_min ?? order.pickup_at_min ?? sim_time_min);
      const deliveryDue = Number(order.delivery_due_min ?? 0);
      const minPhys = computeLoadMinPhysicalMin(order, this.state.settings || {});
      const stillPickupable = earliestPickup >= sim_time_min - 1e-6;
      const stillFeasible = Math.max(sim_time_min, earliestPickup) + minPhys <= deliveryDue + 1e-6;

      if (stillPickupable && stillFeasible) {
        if (!this.state.load_board || typeof this.state.load_board !== 'object') {
          this.state.load_board = { loads: [], next_refill_min: sim_time_min + 15, target_size: 15, next_id: 1, last_synced_sim_min: sim_time_min };
        }
        if (!Array.isArray(this.state.load_board.loads)) this.state.load_board.loads = [];
        const existingIds = new Set(this.state.load_board.loads.map((l) => l.board_id));
        const boardId = (order.origin_board_id && !existingIds.has(order.origin_board_id))
          ? order.origin_board_id
          : `LB-${String(this.state.load_board.next_id++).padStart(4, '0')}`;
        // Fresh hidden competitor claim window (15–60 sim min) so it can be claimed again.
        const claimTtlMin = 15 + Math.floor(rng() * 46);
        this.state.load_board.loads.push({
          board_id: boardId,
          commodity_id: order.commodity_id || null,
          commodity: order.commodity,
          required_trailer_type: order.required_trailer_type,
          required_trailer_subtype: order.required_trailer_subtype || null,
          temp_mode: order.temp_mode || null,
          dedicated_only: Boolean(order.dedicated_only),
          weight_lbs: order.weight_lbs,
          volume_cuft: order.volume_cuft,
          pallet_count: order.pallet_count,
          volume_gal: order.volume_gal ?? null,
          declared_value_usd: order.declared_value_usd ?? 1000,
          origin_terminal: order.origin_terminal,
          destination_terminal: order.destination_terminal,
          road_distance_miles: order.road_distance_miles,
          rate_per_lb_mile: order.rate_per_lb_mile,
          rate_multiplier: 1.0,
          revenue_usd: order.revenue_usd,
          pickup_at_min: earliestPickup,
          earliest_pickup_min: earliestPickup,
          delivery_due_min: deliveryDue,
          due_in_hours: Math.max(1, Math.round(((deliveryDue - sim_time_min) / 60) * 100) / 100),
          posted_at_min: sim_time_min,
          expires_at_min: sim_time_min + claimTtlMin
        });
        returnedToBoard = true;
        returnedBoardId = boardId;
      } else {
        returnReason = 'expired';
      }
    }

    this.save();
    return { ...order, returned_to_board: returnedToBoard, return_reason: returnReason, returned_board_id: returnedBoardId };
  }

  syncLoadBoardNow({ commodities, routing, terminals, rng } = {}) {
    const simTimeMin = Number(this.state.sim_clock?.sim_time_min || 0);
    const res = syncLoadBoardState(this.state.load_board, {
      commodities: commodities || [],
      routing,
      terminals: terminals || this.terminals || [],
      settings: this.state.settings || {},
      simTimeMin,
      rng
    });
    this.state.load_board = res.board;
    if (res.changed) this.save();
    return res;
  }

  acceptLoadBoardOffer(boardId, nowTs = Date.now()) {
    const { sim_time_min } = this.syncClock(nowTs);
    if (!this.state.load_board || !Array.isArray(this.state.load_board.loads)) {
      throw new Error('Load Board is empty.');
    }
    const idx = this.state.load_board.loads.findIndex((l) => l.board_id === boardId);
    if (idx === -1) {
      throw new Error(`Load ${boardId} is no longer available (already claimed by another carrier).`);
    }
    const offer = this.state.load_board.loads[idx];
    if (Number(offer.expires_at_min ?? 0) <= sim_time_min + 1e-6) {
      this.state.load_board.loads.splice(idx, 1);
      this.save();
      throw new Error(`Load ${boardId} expired and was claimed by another carrier.`);
    }
    const minPhys = computeLoadMinPhysicalMin(offer, this.state.settings || {});
    const earliestStart = Math.max(sim_time_min, Number(offer.earliest_pickup_min ?? sim_time_min));
    if (earliestStart + minPhys > Number(offer.delivery_due_min ?? 0) + 1e-6) {
      this.state.load_board.loads.splice(idx, 1);
      this.save();
      throw new Error(`Load ${boardId} can no longer meet its delivery window and was removed.`);
    }
    const order = this.addOrder({
      load_id: '',
      source: 'load_board',
      origin_board_id: offer.board_id,
      commodity_id: offer.commodity_id || null,
      commodity: offer.commodity,
      required_trailer_type: offer.required_trailer_type,
      required_trailer_subtype: offer.required_trailer_subtype,
      temp_mode: offer.temp_mode,
      dedicated_only: offer.dedicated_only,
      weight_lbs: offer.weight_lbs,
      volume_cuft: offer.volume_cuft,
      pallet_count: offer.pallet_count,
      volume_gal: offer.volume_gal,
      declared_value_usd: offer.declared_value_usd,
      origin_terminal: offer.origin_terminal,
      destination_terminal: offer.destination_terminal,
      road_distance_miles: offer.road_distance_miles,
      rate_per_lb_mile: offer.rate_per_lb_mile,
      revenue_usd: offer.revenue_usd,
      pickup_at_min: offer.pickup_at_min,
      earliest_pickup_min: offer.earliest_pickup_min,
      delivery_due_min: offer.delivery_due_min,
      due_in_hours: Math.max(1, Math.round(((Number(offer.delivery_due_min) - sim_time_min) / 60) * 100) / 100)
    });
    this.state.load_board.loads.splice(idx, 1);
    this.save();
    return order;
  }

  recordCompletedDispatch(planResult) {
    const now = new Date().toISOString();
    const planId = this.state.next_ids.plan++;
    const planRecord = {
      id: planId,
      plan_code: `PLN-${String(planId).padStart(4, '0')}`,
      ...structuredClone(planResult),
      created_at: now
    };
    this.state.dispatch_history.unshift(planRecord);

    // Update equipment positions and history logs (V2.0.0 still jumps immediately to destination)
    const dispatchedLoadIds = new Set();
    for (const trip of planResult.trips) {
      for (const lid of trip.order_ids || []) dispatchedLoadIds.add(lid);

      const tractor = this.state.equipment_units.find((u) => u.id === trip.tractor_unit_id);
      const trailer = this.state.equipment_units.find((u) => u.id === trip.trailer_unit_id);

      if (tractor) {
        this.state.location_history.push({
          id: this.state.next_ids.history++,
          equipment_unit_id: tractor.id,
          unit_number: tractor.unit_number,
          consist_id: null,
          from_terminal: tractor.current_terminal,
          to_terminal: trip.destination_terminal,
          reason: 'dispatch',
          notes: `Completed ${planRecord.plan_code} trip #${trip.sequence_no} (${trip.empty_miles} mi empty + ${trip.loaded_miles} mi loaded, ${trip.drive_min || 0} min)`,
          changed_at: now
        });
        tractor.current_terminal = trip.destination_terminal;
        tractor.status = 'Available';
      }

      if (trailer) {
        this.state.location_history.push({
          id: this.state.next_ids.history++,
          equipment_unit_id: trailer.id,
          unit_number: trailer.unit_number,
          consist_id: null,
          from_terminal: trailer.current_terminal,
          to_terminal: trip.destination_terminal,
          reason: 'dispatch',
          notes: `Completed ${planRecord.plan_code} trip #${trip.sequence_no} carrying ${(trip.order_ids || []).join(', ')}`,
          changed_at: now
        });
        trailer.current_terminal = trip.destination_terminal;
        trailer.status = 'Available';
        if (trailer.trailer_type === 'Tanker' && trip.leg_type === 'Loaded') {
          trailer.tank_clean_status = 'Dirty';
          const firstOrd = (trip.order_ids || []).map((oid) => this.state.freight_orders.find((o) => o.id === oid || o.load_id === oid)).find(Boolean);
          if (firstOrd?.commodity) trailer.last_cargo_commodity = firstOrd.commodity;
        }
      }
    }

    for (const ord of this.state.freight_orders) {
      if (dispatchedLoadIds.has(ord.load_id)) ord.status = 'Completed';
    }

    this.save();
    return planRecord;
  }

  addUnitToMaintenance(unitId) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status === 'Archived') throw new Error(`Unit ${unit.unit_number} is archived.`);
    if (unit.status === 'Maintenance') throw new Error(`Unit ${unit.unit_number} is already in Maintenance.`);
    if (unit.status === 'Washing') throw new Error(`Unit ${unit.unit_number} is currently in Wash. Remove it from Wash first.`);
    if (unit.status === 'In Transit') throw new Error(`Unit ${unit.unit_number} is currently In Transit (${unit.active_plan_code || 'active dispatch'}). Wait for completion first.`);
    unit.status = 'Maintenance';
    unit.maintenance_entered_at = new Date().toISOString();
    this.save();
    return unit;
  }

  removeUnitFromMaintenance(unitId) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status !== 'Maintenance') throw new Error(`Unit ${unit.unit_number} is not in Maintenance.`);
    if (unit.active_maintenance) {
      throw new Error(`Unit ${unit.unit_number} is currently being serviced. Wait for completion before releasing.`);
    }
    unit.status = 'Available';
    delete unit.maintenance_entered_at;
    delete unit.maintenance_completed;
    delete unit.tru_service_completed;
    this.save();
    return unit;
  }

  runUnitMaintenance(unitId, serviceMode = 'pm', note = '', nowTs = Date.now()) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status !== 'Maintenance') {
      throw new Error(`Add ${unit.unit_number} to Maintenance before running service.`);
    }
    if (unit.active_maintenance) {
      throw new Error(`Unit ${unit.unit_number} already has a service in progress.`);
    }
    const isTru = serviceMode === 'tru_service';
    if (isTru && unit.trailer_type !== 'Reefer') {
      throw new Error(`TRU Service applies only to Reefer trailers (${unit.unit_number} is not a Reefer).`);
    }
    if (!Array.isArray(this.state.maintenance_records)) this.state.maintenance_records = [];
    const { sim_time_min } = this.syncClock(nowTs);
    const s = this.state.settings || {};
    const isTractor = unit.category === 'tractor';
    const durMin = isTru
      ? Math.max(0, Number(s.tru_pm_minutes ?? 120))
      : isTractor
        ? Math.max(0, Number(s.tractor_pm_minutes ?? 180))
        : Math.max(0, Number(s.trailer_pm_minutes ?? 120));
    const costUsd = isTru
      ? Math.max(0, Number(s.tru_pm_cost_usd ?? 350))
      : isTractor
        ? Math.max(0, Number(s.tractor_pm_cost_usd ?? 450))
        : Math.max(0, Number(s.trailer_pm_cost_usd ?? 250));
    const serviceType = isTru
      ? 'Reefer TRU Service'
      : isTractor
        ? 'Tractor PM Service'
        : 'Trailer PM Service';

    if (durMin > 0) {
      if (isTru) delete unit.tru_service_completed;
      else delete unit.maintenance_completed;
      const activeMaint = {
        started_at_min: sim_time_min,
        end_at_min: sim_time_min + durMin,
        duration_min: durMin,
        cost_usd: costUsd,
        service_mode: isTru ? 'tru_service' : 'pm',
        service_type: serviceType,
        note: String(note || '').trim(),
        status: 'In Progress'
      };
      unit.active_maintenance = activeMaint;
      this.save();
      return {
        ...activeMaint,
        unit_id: unit.id,
        unit_number: unit.unit_number,
        terminal: unit.current_terminal
      };
    }

    const now = new Date(nowTs).toISOString();
    const record = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      unit_id: unit.id,
      unit_number: unit.unit_number,
      category: unit.category,
      terminal: unit.current_terminal,
      service_mode: isTru ? 'tru_service' : 'pm',
      service_type: serviceType,
      duration_min: 0,
      cost_usd: costUsd,
      odometer_at_service: Math.round((Number(unit.odometer_miles) || 0) * 100) / 100,
      tru_hours_at_service: isTru ? Math.round((Number(unit.tru_engine_hours) || 0) * 100) / 100 : null,
      status: 'Completed',
      note: String(note || '').trim(),
      completed_at: now,
      completed_at_sim_min: sim_time_min
    };
    this.state.maintenance_records.unshift(record);
    if (isTru) {
      unit.last_tru_pm_hours = Math.round((Number(unit.tru_engine_hours) || 0) * 100) / 100;
      unit.last_tru_service_at = now;
      unit.tru_service_completed = true;
    } else {
      unit.last_pm_miles = Math.round((Number(unit.odometer_miles) || 0) * 100) / 100;
      unit.last_service_at = now;
      unit.maintenance_completed = true;
    }
    this.save();
    return record;
  }

  /**
   * Idempotently settles any active timed Maintenance / TRU Service whose end_at_min <= sim_time_min.
   * Keeps unit.status === 'Maintenance' so dispatcher manually releases it from Maintenance tab.
   */
  settleCompletedMaintenances() {
    const nowSim = Number(this.state.sim_clock?.sim_time_min || 0);
    const settled = [];
    const nowIso = new Date().toISOString();
    if (!Array.isArray(this.state.maintenance_records)) this.state.maintenance_records = [];

    for (const unit of this.state.equipment_units || []) {
      const am = unit.active_maintenance;
      if (!am) continue;
      if (nowSim + 1e-6 < Number(am.end_at_min ?? 0)) continue;

      const isTru = am.service_mode === 'tru_service';
      const record = {
        id: Date.now() + Math.floor(Math.random() * 1000) + settled.length,
        unit_id: unit.id,
        unit_number: unit.unit_number,
        category: unit.category,
        terminal: unit.current_terminal,
        service_mode: isTru ? 'tru_service' : 'pm',
        service_type: am.service_type || (isTru ? 'Reefer TRU Service' : 'PM Service'),
        duration_min: Number(am.duration_min || 0),
        cost_usd: Number(am.cost_usd || 0),
        odometer_at_service: Math.round((Number(unit.odometer_miles) || 0) * 100) / 100,
        tru_hours_at_service: isTru ? Math.round((Number(unit.tru_engine_hours) || 0) * 100) / 100 : null,
        status: 'Completed',
        note: am.note || '',
        completed_at: nowIso,
        completed_at_sim_min: Number(am.end_at_min ?? nowSim)
      };
      this.state.maintenance_records.unshift(record);
      if (isTru) {
        unit.last_tru_pm_hours = Math.round((Number(unit.tru_engine_hours) || 0) * 100) / 100;
        unit.last_tru_service_at = nowIso;
        unit.tru_service_completed = true;
      } else {
        unit.last_pm_miles = Math.round((Number(unit.odometer_miles) || 0) * 100) / 100;
        unit.last_service_at = nowIso;
        unit.maintenance_completed = true;
      }
      delete unit.active_maintenance;
      settled.push(record);
    }
    return settled;
  }

  addUnitToWash(unitId, washMode = 'truck_wash', terminals = []) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status === 'Archived') throw new Error(`Unit ${unit.unit_number} is archived.`);
    if (unit.status === 'Maintenance') throw new Error(`Unit ${unit.unit_number} is in Maintenance. Remove it from Maintenance first.`);
    if (unit.status === 'In Transit') throw new Error(`Unit ${unit.unit_number} is currently In Transit (${unit.active_plan_code || 'active dispatch'}). Wait for completion first.`);
    if (unit.status === 'Washing') throw new Error(`Unit ${unit.unit_number} is already in Wash.`);
    const term = (terminals || []).find((t) => t.code === unit.current_terminal);
    if (washMode === 'tank_washout') {
      if (unit.category !== 'trailer' || unit.trailer_type !== 'Tanker') {
        throw new Error(`Only Tanker trailers can enter Tank Washout (${unit.unit_number} is not a Tanker).`);
      }
      if (term && !term.has_tank_washout) {
        const certList = (terminals || []).filter((t) => t.has_tank_washout).map((t) => t.code).join(', ');
        throw new Error(`Terminal ${unit.current_terminal} has no certified Tank Washout facility. Move ${unit.unit_number} via Equipment Repositioning to: ${certList}.`);
      }
    }
    unit.status = 'Washing';
    unit.wash_mode = washMode;
    unit.wash_entered_at = new Date().toISOString();
    this.save();
    return unit;
  }

  removeUnitFromWash(unitId) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status !== 'Washing') throw new Error(`Unit ${unit.unit_number} is not in Wash.`);
    if (unit.active_wash) {
      const cycleLabel = unit.wash_mode === 'tank_washout' ? 'CIP cycle' : 'wash cycle';
      throw new Error(`Unit ${unit.unit_number} is currently washing. Wait for the ${cycleLabel} to finish before releasing.`);
    }
    unit.status = 'Available';
    delete unit.wash_mode;
    delete unit.wash_entered_at;
    delete unit.exterior_wash_completed;
    this.save();
    return unit;
  }

  runUnitWash(unitId, note = '', nowTs = Date.now()) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status !== 'Washing') {
      throw new Error(`Add ${unit.unit_number} to Wash before starting a wash.`);
    }
    if (unit.active_wash) {
      throw new Error(`Unit ${unit.unit_number} already has a wash in progress.`);
    }
    if (!Array.isArray(this.state.wash_records)) this.state.wash_records = [];
    const isTankWashout = unit.wash_mode === 'tank_washout';
    const isTractor = unit.category === 'tractor';
    const { sim_time_min } = this.syncClock(nowTs);
    const durMin = isTankWashout
      ? Math.max(0, Number(this.state.settings?.tank_washout_minutes ?? 120))
      : isTractor
        ? Math.max(0, Number(this.state.settings?.tractor_wash_minutes ?? 30))
        : Math.max(0, Number(this.state.settings?.trailer_wash_minutes ?? 25));
    const costUsd = isTankWashout
      ? Math.max(0, Number(this.state.settings?.tank_washout_cost_usd ?? 250))
      : isTractor
        ? Math.max(0, Number(this.state.settings?.tractor_wash_cost_usd ?? 52))
        : Math.max(0, Number(this.state.settings?.trailer_wash_cost_usd ?? 35));
    const washType = isTankWashout ? 'Tank Washout (CIP / Interior)' : 'Truck Wash (Exterior)';

    if (durMin > 0) {
      delete unit.exterior_wash_completed;
      const activeWash = {
        started_at_min: sim_time_min,
        end_at_min: sim_time_min + durMin,
        duration_min: durMin,
        cost_usd: costUsd,
        wash_mode: isTankWashout ? 'tank_washout' : 'truck_wash',
        wash_type: washType,
        note: String(note || '').trim(),
        status: 'In Progress'
      };
      unit.active_wash = activeWash;
      this.save();
      return {
        ...activeWash,
        unit_id: unit.id,
        unit_number: unit.unit_number,
        terminal: unit.current_terminal
      };
    }

    // Duration = 0 completes immediately
    const now = new Date(nowTs).toISOString();
    const record = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      unit_id: unit.id,
      unit_number: unit.unit_number,
      category: unit.category,
      terminal: unit.current_terminal,
      wash_mode: isTankWashout ? 'tank_washout' : 'truck_wash',
      wash_type: washType,
      duration_min: 0,
      cost_usd: costUsd,
      status: 'Completed',
      note: String(note || '').trim(),
      completed_at: now,
      completed_at_sim_min: sim_time_min
    };
    this.state.wash_records.unshift(record);
    if (isTankWashout) {
      unit.tank_clean_status = 'Clean';
      unit.last_washed_at = now;
      unit.last_cargo_commodity = null;
    } else {
      unit.last_exterior_wash_at = now;
      unit.exterior_wash_completed = true;
    }
    this.save();
    return record;
  }

  /**
   * Idempotently settles any active timed Tank Washout whose end_at_min <= sim_time_min.
   * Keeps unit.status === 'Washing' so dispatcher manually releases it from Wash tab.
   */
  settleCompletedWashes() {
    const nowSim = Number(this.state.sim_clock?.sim_time_min || 0);
    const settled = [];
    const nowIso = new Date().toISOString();
    if (!Array.isArray(this.state.wash_records)) this.state.wash_records = [];

    for (const unit of this.state.equipment_units || []) {
      const aw = unit.active_wash;
      if (!aw) continue;
      if (nowSim + 1e-6 < Number(aw.end_at_min ?? 0)) continue;

      const isTankWashout = (aw.wash_mode || unit.wash_mode) === 'tank_washout';
      const record = {
        id: Date.now() + Math.floor(Math.random() * 1000) + settled.length,
        unit_id: unit.id,
        unit_number: unit.unit_number,
        category: unit.category,
        terminal: unit.current_terminal,
        wash_mode: isTankWashout ? 'tank_washout' : 'truck_wash',
        wash_type: aw.wash_type || (isTankWashout ? 'Tank Washout (CIP / Interior)' : 'Truck Wash (Exterior)'),
        duration_min: Number(aw.duration_min || 0),
        cost_usd: Number(aw.cost_usd || 0),
        status: 'Completed',
        note: aw.note || '',
        completed_at: nowIso,
        completed_at_sim_min: Number(aw.end_at_min ?? nowSim)
      };
      this.state.wash_records.unshift(record);
      if (isTankWashout) {
        unit.tank_clean_status = 'Clean';
        unit.last_washed_at = nowIso;
        unit.last_cargo_commodity = null;
      } else {
        unit.last_exterior_wash_at = nowIso;
        unit.exterior_wash_completed = true;
      }
      delete unit.active_wash;
      // Intentionally keep unit.status === 'Washing' for manual release
      settled.push(record);
    }
    return settled;
  }

  buyPart(partModel, qty = 1) {
    if (!partModel || !partModel.part_code) throw new Error('Invalid part model.');
    const addQty = Math.max(1, Math.floor(Number(qty) || 1));
    if (!Array.isArray(this.state.parts_inventory)) this.state.parts_inventory = [];
    let row = this.state.parts_inventory.find((p) => p.part_code === partModel.part_code);
    const now = new Date().toISOString();
    if (!row) {
      row = {
        part_code: partModel.part_code,
        part_type: partModel.part_type || 'Side Skirt',
        manufacturer: partModel.manufacturer,
        model_name: partModel.model_name,
        compatible_trailer_types: [...(partModel.compatible_trailer_types || [])],
        specs_snapshot: structuredClone(partModel.specs || {}),
        quantity: 0,
        last_purchased_at: now
      };
      this.state.parts_inventory.push(row);
    }
    row.quantity += addQty;
    row.last_purchased_at = now;
    this.save();
    return row;
  }

  installSideSkirt(unitId, partCode) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status !== 'Maintenance') {
      throw new Error(`Add ${unit.unit_number} to Maintenance before installing a Side Skirt.`);
    }
    if (unit.category !== 'trailer' || !['Dry Van', 'Reefer'].includes(unit.trailer_type)) {
      throw new Error(`Side Skirts can only be installed on Dry Van or Reefer trailers (${unit.unit_number} is not eligible).`);
    }
    if (unit.has_side_skirt) {
      throw new Error(`${unit.unit_number} already has a Side Skirt installed. Remove it first.`);
    }
    if (!Array.isArray(this.state.parts_inventory)) this.state.parts_inventory = [];
    const part = this.state.parts_inventory.find((p) => p.part_code === partCode && p.quantity > 0);
    if (!part) throw new Error('Selected Side Skirt is out of stock. Buy it from Dealer → Parts & Accessories first.');

    part.quantity -= 1;
    const now = new Date().toISOString();
    unit.has_side_skirt = true;
    unit.side_skirt_part_code = part.part_code;
    unit.side_skirt_name = `${part.manufacturer} ${part.model_name}`;
    unit.skirt_weight_lbs = Number(part.specs_snapshot?.weight_lbs) || 0;
    unit.skirt_fuel_bonus_pct = Number(part.specs_snapshot?.fuel_bonus_pct) || 0;

    if (!Array.isArray(this.state.maintenance_records)) this.state.maintenance_records = [];
    const record = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      unit_id: unit.id,
      unit_number: unit.unit_number,
      category: unit.category,
      terminal: unit.current_terminal,
      service_type: `Install Side Skirt: ${unit.side_skirt_name}`,
      duration_min: 0,
      cost_usd: 0,
      status: 'Completed',
      note: '',
      completed_at: now
    };
    this.state.maintenance_records.unshift(record);
    this.save();
    return { unit, record };
  }

  removeSideSkirt(unitId) {
    const unit = this.state.equipment_units.find((u) => u.id === Number(unitId));
    if (!unit) throw new Error('Equipment unit not found.');
    if (unit.status !== 'Maintenance') {
      throw new Error(`Add ${unit.unit_number} to Maintenance before removing a Side Skirt.`);
    }
    if (!unit.has_side_skirt) throw new Error(`${unit.unit_number} does not have a Side Skirt installed.`);

    if (!Array.isArray(this.state.parts_inventory)) this.state.parts_inventory = [];
    const partCode = unit.side_skirt_part_code;
    const partName = unit.side_skirt_name || partCode;
    let part = this.state.parts_inventory.find((p) => p.part_code === partCode);
    if (part) {
      part.quantity += 1;
    } else if (partCode) {
      this.state.parts_inventory.push({
        part_code: partCode,
        part_type: 'Side Skirt',
        manufacturer: '',
        model_name: partName,
        compatible_trailer_types: ['Dry Van', 'Reefer'],
        specs_snapshot: { weight_lbs: unit.skirt_weight_lbs || 0, fuel_bonus_pct: unit.skirt_fuel_bonus_pct || 0 },
        quantity: 1,
        last_purchased_at: new Date().toISOString()
      });
    }

    unit.has_side_skirt = false;
    delete unit.side_skirt_part_code;
    delete unit.side_skirt_name;
    unit.skirt_weight_lbs = 0;
    unit.skirt_fuel_bonus_pct = 0;

    if (!Array.isArray(this.state.maintenance_records)) this.state.maintenance_records = [];
    const now = new Date().toISOString();
    const record = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      unit_id: unit.id,
      unit_number: unit.unit_number,
      category: unit.category,
      terminal: unit.current_terminal,
      service_type: `Remove Side Skirt: ${partName}`,
      duration_min: 0,
      cost_usd: 0,
      status: 'Completed',
      note: 'Returned to Parts Inventory',
      completed_at: now
    };
    this.state.maintenance_records.unshift(record);
    this.save();
    return { unit, record };
  }

  exportBackupJson() {
    return JSON.stringify(
      {
        app: 'Trucking Simulator V2.0.0',
        exported_at: new Date().toISOString(),
        schema_version: this.state.schema_version,
        data: this.state
      },
      null,
      2
    );
  }

  importBackupJson(rawJson) {
    const parsed = JSON.parse(rawJson);
    const payload = parsed.data || parsed;
    if (!payload.settings || !Array.isArray(payload.equipment_units)) {
      throw new Error('Invalid backup file structure.');
    }
    this.state = this.migrateIfNeeded(payload);
    this.save();
    return this.state;
  }

  /* ==================== V4.0.0 Global Simulation Clock & Active Dispatches ==================== */

  ensureClockState() {
    const nowTs = Date.now();
    if (!this.state.sim_clock || typeof this.state.sim_clock !== 'object') {
      this.state.sim_clock = {
        anchor_sim_min: 0,
        anchor_real_ts: nowTs,
        sim_time_min: 0,
        last_real_ts: nowTs,
        time_scale: 1,
        is_paused: false
      };
    } else {
      if (this.state.sim_clock.anchor_sim_min == null) {
        this.state.sim_clock.anchor_sim_min = Math.max(0, Number(this.state.sim_clock.sim_time_min || 0));
      }
      if (this.state.sim_clock.anchor_real_ts == null) {
        this.state.sim_clock.anchor_real_ts = Number(this.state.sim_clock.last_real_ts || nowTs);
      }
      if (!(Number(this.state.sim_clock.time_scale) > 0)) {
        this.state.sim_clock.time_scale = 1;
      }
    }
    if (!Array.isArray(this.state.active_dispatches)) this.state.active_dispatches = [];
    return this.state.sim_clock;
  }

  /**
   * Pure anchor-based clock derivation (zero tick accumulation drift).
   * Re-anchors ONLY on user controls (pause/play, speed change, +1h/+4h, Next Event) or future-timestamp self-heal.
   */
  syncClock(nowTs = Date.now()) {
    const clk = this.ensureClockState();
    const ts = Number(nowTs);
    // Defensive self-heal if anchor_real_ts is unreasonably in the future (>5 min)
    if (Number(clk.anchor_real_ts) > ts + 300000) {
      clk.anchor_real_ts = ts;
      clk.last_real_ts = ts;
    }
    const simNow = computeAnchoredSimTime(clk, ts);
    clk.sim_time_min = simNow;
    if (ts >= Number(clk.last_real_ts || 0)) clk.last_real_ts = ts;
    const settledPlans = this.settleCompletedDispatches();
    const settledWashes = this.settleCompletedWashes();
    const settledMaintenances = this.settleCompletedMaintenances();
    return { settledPlans, settledWashes, settledMaintenances, sim_time_min: simNow };
  }

  _reanchorClock(newSimMin, nowTs = Date.now()) {
    const clk = this.ensureClockState();
    const ts = Number(nowTs);
    const val = Math.max(0, Number(newSimMin) || 0);
    clk.anchor_sim_min = val;
    clk.anchor_real_ts = ts;
    clk.sim_time_min = val;
    clk.last_real_ts = ts;
    return clk;
  }

  setClockPaused(paused, nowTs = Date.now()) {
    const { sim_time_min } = this.syncClock(nowTs);
    this._reanchorClock(sim_time_min, nowTs);
    this.state.sim_clock.is_paused = Boolean(paused);
    this.save();
    return this.state.sim_clock;
  }

  setClockScale(scale, nowTs = Date.now()) {
    const { sim_time_min } = this.syncClock(nowTs);
    this._reanchorClock(sim_time_min, nowTs);
    const s = Number(scale);
    this.state.sim_clock.time_scale = s > 0 ? s : 1;
    this.save();
    return this.state.sim_clock;
  }

  advanceClock(deltaMinutes, nowTs = Date.now()) {
    const { sim_time_min } = this.syncClock(nowTs);
    const d = Math.max(0, Number(deltaMinutes) || 0);
    this._reanchorClock(sim_time_min + d, nowTs);
    const settledPlans = this.settleCompletedDispatches();
    const settledWashes = this.settleCompletedWashes();
    const settledMaintenances = this.settleCompletedMaintenances();
    this.save();
    return { settledPlans, settledWashes, settledMaintenances, sim_time_min: this.state.sim_clock.sim_time_min };
  }

  advanceToNextEvent(nowTs = Date.now()) {
    const { sim_time_min } = this.syncClock(nowTs);
    const next = findNextEventMin(this.state.active_dispatches, sim_time_min, this.state.equipment_units);
    if (next == null) {
      return { advanced: false, settledPlans: [], settledWashes: [], settledMaintenances: [], sim_time_min };
    }
    this._reanchorClock(next, nowTs);
    const settledPlans = this.settleCompletedDispatches();
    const settledWashes = this.settleCompletedWashes();
    const settledMaintenances = this.settleCompletedMaintenances();
    this.save();
    return { advanced: true, settledPlans, settledWashes, settledMaintenances, sim_time_min: this.state.sim_clock.sim_time_min };
  }

  /**
   * Starts a Freight Dispatch or Manual Repositioning plan into Active Dispatches.
   * Re-anchors timestamps to current sim_time_min so no leg starts in the past.
   * Locks ONLY the assigned tractors, trailers, and orders so idle fleet units can dispatch concurrently.
   */
  startDispatch(planResult, nowTs = Date.now(), opts = {}) {
    this.syncClock(nowTs);
    const clk = this.ensureClockState();
    const trips = planResult?.trips || [];
    if (trips.length === 0) throw new Error('Cannot start an empty dispatch plan.');

    // Validate all referenced tractors, trailers, and orders are still free
    const tractorIds = new Set();
    const trailerIds = new Set();
    const orderLoadIds = new Set();
    for (const t of trips) {
      if (t.tractor_unit_id != null) tractorIds.add(t.tractor_unit_id);
      if (t.trailer_unit_id != null) trailerIds.add(t.trailer_unit_id);
      for (const oid of t.order_ids || []) orderLoadIds.add(oid);
      for (const pid of t.pickup_ids || []) orderLoadIds.add(pid);
    }

    for (const id of tractorIds) {
      const u = this.state.equipment_units.find((x) => x.id === id);
      if (!u) throw new Error(`Tractor #${id} not found.`);
      if (u.status !== 'Available') {
        throw new Error(`Tractor ${u.unit_number} is no longer Available (status: ${u.status}). Re-run optimization.`);
      }
    }
    for (const id of trailerIds) {
      const u = this.state.equipment_units.find((x) => x.id === id);
      if (!u) throw new Error(`Trailer #${id} not found.`);
      if (u.status !== 'Available') {
        throw new Error(`Trailer ${u.unit_number} is no longer Available (status: ${u.status}). Re-run optimization.`);
      }
    }
    for (const lid of orderLoadIds) {
      const ord = this.state.freight_orders.find((o) => o.load_id === lid);
      if (ord && ord.status !== 'Open') {
        throw new Error(`Order ${lid} is no longer Open (status: ${ord.status}). Re-run optimization.`);
      }
    }

    // V7.0.1: Assign real eligible driver per tractor BEFORE mutating any state.
    const assignedDriverByTractor = new Map();
    const hasRoster = Array.isArray(this.state.drivers) && this.state.drivers.length > 0;
    if (hasRoster) {
      const takenDriverIds = new Set();
      for (const id of tractorIds) {
        const trk = this.state.equipment_units.find((x) => x.id === id);
        let drv = findEligibleDriverForTractor(this.state, trk, clk.sim_time_min);
        if (drv && takenDriverIds.has(drv.id)) {
          // For slip-seat Day Cab fleets, pick another idle Local driver at the same terminal
          drv = (this.state.drivers || []).find((d) => (
            d.type === 'Local'
            && d.current_terminal === trk?.current_terminal
            && d.status === 'Available'
            && !takenDriverIds.has(d.id)
            && (Number(d.hos_rest_until_min) || 0) <= clk.sim_time_min
          )) || null;
        }
        if (!drv) {
          throw new Error(`No eligible driver available at ${trk?.current_terminal || '?'} for ${trk?.unit_number || `Tractor #${id}`}. Hire or wait for a driver first.`);
        }
        takenDriverIds.add(drv.id);
        assignedDriverByTractor.set(id, drv);
      }
    }

    const planId = this.state.next_ids.plan++;
    const planCode = `PLN-${String(planId).padStart(4, '0')}`;
    const anchored = anchorPlanToSimTime(planResult, clk.sim_time_min);

    // Stamp driver identity & settle driver_cost_usd using the actual driver's CPM
    let recomputedDriverTotal = 0;
    let driverCostChanged = false;
    for (const trip of anchored.trips || []) {
      const drv = assignedDriverByTractor.get(trip.tractor_unit_id);
      if (drv) {
        trip.driver_id = drv.id;
        trip.driver_code = drv.driver_code || formatDefaultDriverCode(drv.id);
        trip.driver_name = drv.name;
        trip.driver_type = drv.type;
        trip.driver_cpm = drv.driver_cpm;
        const miles = Math.max(0, Number((trip.empty_miles || 0) + (trip.loaded_miles || 0)) || 0);
        const exactDriverCost = Math.round(miles * Number(drv.driver_cpm || 0.65) * 100) / 100;
        const prevCost = Number(trip.driver_cost_usd || 0);
        trip.driver_cost_usd = exactDriverCost;
        if (Math.abs(exactDriverCost - prevCost) > 0.005) {
          trip.cost_usd = Math.round((Number(trip.cost_usd || 0) - prevCost + exactDriverCost) * 100) / 100;
          driverCostChanged = true;
        }
        recomputedDriverTotal += exactDriverCost;
      }
    }
    if (driverCostChanged) {
      const oldTotalDrv = Number(anchored.total_driver_cost_usd || 0);
      anchored.total_driver_cost_usd = Math.round(recomputedDriverTotal * 100) / 100;
      const deltaDrvCost = anchored.total_driver_cost_usd - oldTotalDrv;
      if (anchored.total_cost_usd != null) {
        anchored.total_cost_usd = Math.round((Number(anchored.total_cost_usd) + deltaDrvCost) * 100) / 100;
      }
      if (anchored.total_estimated_profit_usd != null) {
        anchored.total_estimated_profit_usd = Math.round((Number(anchored.total_estimated_profit_usd) - deltaDrvCost) * 100) / 100;
      }
    }

    // V7.4.2: Arrival Queue Snapshot — lock origin/dest gate queue wait BEFORE HOS calculation
    // so subsequent 10-min terminal queue updates never mutate in-progress trips or cause progress jumps.
    if (this.state.terminal_queues?.queues) {
      for (const trip of anchored.trips || []) {
        if ((trip.leg_type || 'Loaded') !== 'Loaded') continue;
        if (trip.origin_gate_queue_min == null) {
          const origRef = Number(trip.load_start_min ?? trip.start_min ?? clk.sim_time_min);
          trip.origin_gate_queue_min = getTerminalQueueWait(this.state, trip.origin_terminal, origRef);
        }
        if (trip.dest_gate_queue_min == null) {
          const destRef = Number(trip.arrive_min ?? trip.end_min ?? clk.sim_time_min);
          trip.dest_gate_queue_min = getTerminalQueueWait(this.state, trip.destination_terminal, destRef);
        }
      }
    }

    // V7.1.0 / V7.4.3: Schedule real in-transit legal rest stops along actual highway route
    const tmList = Array.isArray(opts.terminals) && opts.terminals.length > 0 ? opts.terminals : (this.terminals || []);
    const simDrvById = new Map();
    const shiftByDriverId = new Map();
    const sortedForHos = [...(anchored.trips || [])].sort((a, b) => (Number(a.start_min) || 0) - (Number(b.start_min) || 0));
    let maxEndMin = Number(anchored.end_at_min || clk.sim_time_min);
    for (const trip of sortedForHos) {
      if (trip.driver_id == null) continue;
      const realDrv = (this.state.drivers || []).find((d) => Number(d.id) === Number(trip.driver_id));
      if (!realDrv) continue;
      if (!simDrvById.has(realDrv.id)) {
        simDrvById.set(realDrv.id, {
          ...realDrv,
          hos_cycle_days: Array.isArray(realDrv.hos_cycle_days) ? [...realDrv.hos_cycle_days] : [0, 0, 0, 0, 0, 0, 0, 0],
        });
      }
      const simDrv = simDrvById.get(realDrv.id);
      const priorShift = Number(shiftByDriverId.get(realDrv.id) || 0);
      if (priorShift > 0) {
        if (trip.pre_trip_start_min != null) trip.pre_trip_start_min = Number(trip.pre_trip_start_min) + priorShift;
        if (trip.pre_trip_end_min != null) trip.pre_trip_end_min = Number(trip.pre_trip_end_min) + priorShift;
        if (trip.load_start_min != null) trip.load_start_min = Number(trip.load_start_min) + priorShift;
        if (trip.start_min != null) trip.start_min = Number(trip.start_min) + priorShift;
        if (trip.arrive_min != null) trip.arrive_min = Number(trip.arrive_min) + priorShift;
        if (trip.end_min != null) trip.end_min = Number(trip.end_min) + priorShift;
        if (trip.post_trip_start_min != null) trip.post_trip_start_min = Number(trip.post_trip_start_min) + priorShift;
        if (trip.post_trip_end_min != null) trip.post_trip_end_min = Number(trip.post_trip_end_min) + priorShift;
      }
      const legStart = Number(trip.start_min ?? clk.sim_time_min);
      const driveMin = Math.max(0, Math.round(Number(trip.drive_min ?? ((trip.arrive_min ?? legStart) - legStart)) || 0));
      const odBefore = trip.load_start_min != null && legStart > Number(trip.load_start_min)
        ? Math.max(0, Math.round(legStart - Number(trip.load_start_min)))
        : 0;
      const shortHaul = isShortHaulEligible(realDrv, trip.origin_terminal, [trip.destination_terminal], tmList);
      let routePath = null;
      if (opts.roadGraph && typeof opts.roadGraph.findShortestPath === 'function' && trip.origin_terminal && trip.destination_terminal && trip.origin_terminal !== trip.destination_terminal) {
        try { routePath = opts.roadGraph.findShortestPath(trip.origin_terminal, trip.destination_terminal, { mode: 'time' }); } catch { routePath = null; }
      }
      const adverseDriving = routeHasAdverseConditions(routePath, opts.roadGraph || null);
      const odAfter = Math.max(
        0,
        Math.round(Number(trip.unload_min || 0) + Math.max(0, Number(trip.post_trip_end_min ?? 0) - Number(trip.post_trip_start_min ?? 0)))
      );
      const res = buildAbsoluteRestStopsForLeg(simDrv, driveMin, odBefore, legStart, {
        isShortHaulExempt: shortHaul,
        onDutyAfterDriveMin: odAfter,
        adverseDriving,
        routePath,
        simTimeMin: legStart,
        roadGraph: opts.roadGraph || null,
        terminals: tmList,
        fromTerminal: trip.origin_terminal,
        toTerminal: trip.destination_terminal,
      });
      if (res.adverseDrivingUsed) {
        trip.hos_adverse_driving = true;
      }
      if (res.restStops.length > 0) {
        trip.hos_rest_stops = res.restStops;
        trip.hos_extra_rest_min = res.extraRestMin;
        if (trip.arrive_min != null) trip.arrive_min = Number(trip.arrive_min) + res.extraRestMin;
        if (trip.end_min != null) trip.end_min = Number(trip.end_min) + res.extraRestMin;
        if (trip.post_trip_start_min != null) trip.post_trip_start_min = Number(trip.post_trip_start_min) + res.extraRestMin;
        if (trip.post_trip_end_min != null) trip.post_trip_end_min = Number(trip.post_trip_end_min) + res.extraRestMin;
        shiftByDriverId.set(realDrv.id, priorShift + res.extraRestMin);
      }
      trip.hos_end_snapshot = res.endHos;
      Object.assign(simDrv, res.endHos);
      const tEnd = Number(trip.post_trip_end_min ?? trip.end_min ?? trip.arrive_min ?? maxEndMin);
      if (tEnd > maxEndMin) maxEndMin = tEnd;
    }
    // V7.4.1: Keep tractor_schedules & order_schedules strictly synchronized when HOS rest stops shift trips
    const hasAnyHosShift = sortedForHos.some((t) => Number(t.hos_extra_rest_min || 0) > 0);
    if (hasAnyHosShift) {
      for (const ts of anchored.tractor_schedules || []) {
        const tTrips = sortedForHos.filter((t) => t.tractor_unit_id === ts.tractor_unit_id);
        if (tTrips.length > 0) {
          let tsEnd = Number(ts.end_min || 0);
          for (let li = 0; li < Math.min(tTrips.length, (ts.legs || []).length); li++) {
            const srcT = tTrips[li];
            const dstL = ts.legs[li];
            for (const k of ['pre_trip_start_min', 'pre_trip_end_min', 'load_start_min', 'start_min', 'arrive_min', 'end_min', 'post_trip_start_min', 'post_trip_end_min']) {
              if (srcT[k] != null) dstL[k] = srcT[k];
            }
            const legEnd = Number(dstL.post_trip_end_min ?? dstL.end_min ?? 0);
            if (legEnd > tsEnd) tsEnd = legEnd;
          }
          ts.end_min = tsEnd;
        }
      }
    }
    if (hasAnyHosShift) for (const os of anchored.order_schedules || []) {
      const oTrips = sortedForHos.filter((t) => (t.order_ids || []).includes(os.load_id) || (t.carried_order_ids || []).includes(os.load_id));
      const lastTrip = oTrips[oTrips.length - 1];
      if (lastTrip?.end_min != null) {
        if (Number(lastTrip.end_min) > Number(os.delivery_min || 0)) {
          os.delivery_min = Number(lastTrip.end_min);
        }
        if (Number(lastTrip.end_min) > Number(os.eta_min || 0)) {
          os.eta_min = Number(lastTrip.end_min);
        }
      }
      if (Array.isArray(os.legs)) {
        for (let li = 0; li < Math.min(oTrips.length, os.legs.length); li++) {
          for (const k of ['load_start_min', 'start_min', 'arrive_min', 'end_min']) {
            if (oTrips[li][k] != null) os.legs[li][k] = oTrips[li][k];
          }
        }
      }
    }
    if (maxEndMin > Number(anchored.end_at_min || 0)) {
      const addedTotal = maxEndMin - Number(anchored.end_at_min || clk.sim_time_min);
      anchored.end_at_min = maxEndMin;
      if (anchored.makespan_min != null) {
        anchored.makespan_min = Math.round(Number(anchored.makespan_min) + addedTotal);
      }
    }

    // V7.3.4: Just-in-Time back-schedule leading empty reposition legs ahead of future pickups
    applyJitRepositionBackschedule(anchored.trips, 30);

    // V7.4.5: Detect missed pickup windows & apply configurable penalty (default $200/order, US TONU/missed appt median)
    const missedPickupPenaltyPerOrder = Math.max(0, Number(this.state.settings?.missed_pickup_penalty_usd_per_order ?? 200) || 0);
    const missedPickupOrders = [];
    for (const trip of anchored.trips || []) {
      if ((trip.leg_type || 'Loaded') !== 'Loaded') continue;
      const loadStart = Number(trip.load_start_min ?? trip.start_min);
      for (const oid of trip.pickup_ids || trip.order_ids || []) {
        const ord = (this.state.freight_orders || []).find((o) => o.load_id === oid);
        const winEnd = ord?.pickup_window_end_min != null ? Number(ord.pickup_window_end_min) : null;
        if (winEnd != null && Number.isFinite(winEnd) && Number.isFinite(loadStart) && loadStart > winEnd) {
          const latePickupMin = Math.round(loadStart - winEnd);
          missedPickupOrders.push({ load_id: oid, late_pickup_min: latePickupMin, penalty_usd: missedPickupPenaltyPerOrder });
          trip.missed_pickup = true;
          trip.missed_pickup_min = latePickupMin;
        }
      }
    }
    if (missedPickupOrders.length > 0) {
      const totalMissedFee = Math.round(missedPickupOrders.reduce((s, m) => s + m.penalty_usd, 0) * 100) / 100;
      anchored.missed_pickup_orders = missedPickupOrders;
      anchored.missed_pickup_penalty_usd = totalMissedFee;
      if (anchored.total_cost_usd != null) anchored.total_cost_usd = Math.round((Number(anchored.total_cost_usd) + totalMissedFee) * 100) / 100;
      if (anchored.total_estimated_profit_usd != null) anchored.total_estimated_profit_usd = Math.round((Number(anchored.total_estimated_profit_usd) - totalMissedFee) * 100) / 100;
    }

    // V7.3.0: Option B TMS reserved_windows check & future pre-plan scheduling
    const planWin = computePlanWindow(anchored, clk.sim_time_min);
    const isFutureScheduled = planWin.startMin > (clk.sim_time_min + SCHEDULE_PRE_DISPATCH_BUFFER_MIN);

    // Check reserved window conflicts & geographic continuity for all assigned tractors, trailers, and drivers
    const thisLastTrip = sortedForHos[sortedForHos.length - 1] || (anchored.trips || [])[0] || {};
    const thisEndTerm = thisLastTrip.destination_terminal || null;
    for (const id of tractorIds) {
      const u = this.state.equipment_units.find((x) => x.id === id);
      if (u) {
        const cf = hasScheduleConflict(u, planWin.startMin, planWin.endMin, SCHEDULE_PRE_DISPATCH_BUFFER_MIN);
        if (cf) {
          // V7.4.1: Allow a Fill-In load to replace a Scheduled plan's leading empty reposition window
          // if the fill-in ends within 100 mi of first_loaded_origin and arrives >= 30m before first_loaded_start_min.
          const targetAnchor = cf.first_loaded_origin || cf.origin_terminal;
          const loadedStart = Number(cf.first_loaded_start_min ?? cf.start_min);
          let dhMi = Infinity;
          if (thisEndTerm && targetAnchor) {
            if (thisEndTerm === targetAnchor) dhMi = 0;
            else if (opts.routing && typeof opts.routing.getDistance === 'function') {
              try { dhMi = Number(opts.routing.getDistance(thisEndTerm, targetAnchor)?.distance_miles); } catch { dhMi = Infinity; }
            }
          }
          const dhDriveMin = (Number.isFinite(dhMi) && dhMi > 0) ? Math.round((dhMi / 45) * 60) : 0;
          const canReplaceEmpty = cf.first_loaded_start_min != null
            && Number.isFinite(dhMi)
            && dhMi <= FILL_IN_MAX_DEADHEAD_MI + 1e-6
            && (planWin.endMin + dhDriveMin + FILL_IN_BUFFER_MIN) <= loadedStart + 1e-6;
          if (!canReplaceEmpty) {
            throw new Error(`Tractor ${u.unit_number} has a reserved schedule conflict with ${cf.plan_code}.`);
          }
        }
        // V7.4.0: Allow fill-in run ending at reservation origin/pickup OR within fixed 100 mi deadhead radius
        const nextWin = (u.reserved_windows || []).find((w) => Number(w.start_min) >= planWin.endMin);
        if (nextWin && thisEndTerm) {
          const okTerms = new Set([nextWin.origin_terminal, nextWin.first_loaded_origin].filter(Boolean));
          if (okTerms.size > 0 && !okTerms.has(thisEndTerm)) {
            const targetAnchor = nextWin.first_loaded_origin || nextWin.origin_terminal;
            let dhMi = Infinity;
            try {
              if (opts.routing && typeof opts.routing.getDistance === 'function') {
                dhMi = Number(opts.routing.getDistance(thisEndTerm, targetAnchor)?.distance_miles);
              }
            } catch {
              dhMi = Infinity;
            }
            if (!Number.isFinite(dhMi) || dhMi > FILL_IN_MAX_DEADHEAD_MI + 1e-6) {
              throw new Error(`Tractor ${u.unit_number} cannot end at ${thisEndTerm} (>${FILL_IN_MAX_DEADHEAD_MI} mi from ${targetAnchor}) before reserved plan ${nextWin.plan_code}.`);
            }
          }
        }
      }
    }
    for (const id of trailerIds) {
      const u = this.state.equipment_units.find((x) => x.id === id);
      if (u) {
        const cf = hasScheduleConflict(u, planWin.startMin, planWin.endMin, SCHEDULE_PRE_DISPATCH_BUFFER_MIN);
        if (cf) {
          throw new Error(`Trailer ${u.unit_number} has a reserved schedule conflict with ${cf.plan_code}.`);
        }
      }
    }
    for (const drv of assignedDriverByTractor.values()) {
      const cf = hasScheduleConflict(drv, planWin.startMin, planWin.endMin, SCHEDULE_PRE_DISPATCH_BUFFER_MIN);
      if (cf) {
        throw new Error(`Driver ${drv.driver_code || drv.name} has a reserved schedule conflict with ${cf.plan_code}.`);
      }
    }

    // V7.3.3: For Scheduled future dispatches, align pre-trip right before actual load start
    // (real drivers inspect shortly before departure, never 16h early).
    if (isFutureScheduled) {
      for (const tr of anchored.trips || []) {
        const depStart = Number(tr.load_start_min ?? tr.start_min);
        if (Number.isFinite(depStart) && tr.pre_trip_start_min != null && tr.pre_trip_end_min != null) {
          const dur = Math.max(0, Number(tr.pre_trip_end_min) - Number(tr.pre_trip_start_min));
          if (dur > 0 && Number(tr.pre_trip_end_min) < depStart - 1) {
            tr.pre_trip_end_min = depStart;
            tr.pre_trip_start_min = Math.max(clk.sim_time_min, depStart - dur);
          }
        }
      }
    }

    // V7.3.3: Spread ...anchored FIRST so anchored.status never overwrites 'Scheduled' / 'In Progress'.
    const activeRecord = {
      ...anchored,
      id: planId,
      plan_code: planCode,
      planned_at_min: planResult?.planned_at_min ?? clk.sim_time_min,
      plan_kind: anchored.is_manual_reposition ? 'Reposition' : 'Freight',
      status: isFutureScheduled ? 'Scheduled' : 'In Progress',
      start_at_min: planWin.startMin,
      delayed_start: false,
      created_at: new Date(nowTs).toISOString(),
    };

    if (isFutureScheduled) {
      // Reserve time window only — keep equipment & drivers Available for non-conflicting fill-in runs!
      const firstTrip = sortedForHos[0] || (anchored.trips || [])[0] || {};
      const lastTrip = sortedForHos[sortedForHos.length - 1] || firstTrip;
      const firstLoaded = sortedForHos.find((t) => (t.leg_type || 'Loaded') === 'Loaded') || firstTrip;
      const winPayload = {
        plan_code: planCode,
        start_min: planWin.startMin,
        end_min: planWin.endMin,
        origin_terminal: firstTrip.origin_terminal || null,
        first_loaded_origin: firstLoaded.origin_terminal || null,
        first_loaded_start_min: Number(firstLoaded.load_start_min ?? firstLoaded.start_min ?? planWin.startMin),
        destination_terminal: lastTrip.destination_terminal || null,
      };
      for (const drv of assignedDriverByTractor.values()) addReservedWindow(drv, winPayload);
      for (const id of tractorIds) {
        const u = this.state.equipment_units.find((x) => x.id === id);
        if (u) addReservedWindow(u, winPayload);
      }
      for (const id of trailerIds) {
        const u = this.state.equipment_units.find((x) => x.id === id);
        if (u) addReservedWindow(u, winPayload);
      }
    } else {
      // Lock assigned drivers immediately
      for (const drv of assignedDriverByTractor.values()) {
        drv.status = 'Driving';
        drv.active_plan_code = planCode;
      }

      // Lock only the assigned units & orders immediately (+ V7.3.2 sim-time pre-trip stamp)
      for (const id of tractorIds) {
        const u = this.state.equipment_units.find((x) => x.id === id);
        if (u) {
          u.status = 'In Transit';
          u.active_plan_code = planCode;
          const firstTr = sortedForHos.find((tr) => tr.tractor_unit_id === id);
          if (firstTr && firstTr.pre_trip_end_min != null) {
            const ptMin = Number(firstTr.pre_trip_end_min);
            u.last_pre_trip_sim_min = ptMin;
            u.last_pre_trip_abs_day = Math.floor(ptMin / 1440);
            u.last_pre_trip_driver_id = assignedDriverByTractor.get(id)?.id ?? firstTr.driver_id ?? null;
            u.last_pre_trip_trailer_id = firstTr.trailer_unit_id ?? null;
          }
        }
      }
      for (const id of trailerIds) {
        const u = this.state.equipment_units.find((x) => x.id === id);
        if (u) {
          u.status = 'In Transit';
          u.active_plan_code = planCode;
        }
      }
    }
    for (const lid of orderLoadIds) {
      const ord = this.state.freight_orders.find((o) => o.load_id === lid);
      if (ord) {
        ord.status = 'In Progress';
        ord.active_plan_code = planCode;
      }
    }

    this.state.active_dispatches.push(activeRecord);
    this.save();
    return activeRecord;
  }

  /**
   * Idempotently settles any active dispatch whose final leg end_min <= sim_time_min.
   */

  cancelActiveDispatch(planCode, nowTs = Date.now()) {
    this.syncClock(nowTs);
    const clk = this.ensureClockState();
    const list = this.state.active_dispatches || [];
    const idx = list.findIndex((p) => p.plan_code === planCode);
    if (idx === -1) throw new Error(`Active dispatch ${planCode} not found.`);
    const plan = list[idx];
    if (!canCancelActiveDispatch(plan, clk.sim_time_min)) {
      throw new Error(`Cannot cancel ${planCode}: equipment has already started loading or driving.`);
    }
    for (const u of this.state.equipment_units) {
      removeReservedWindow(u, planCode);
      if (u.active_plan_code === planCode) {
        u.status = 'Available';
        delete u.active_plan_code;
      }
    }
    for (const d of this.state.drivers || []) {
      removeReservedWindow(d, planCode);
      if (d.active_plan_code === planCode) {
        d.status = 'Available';
        delete d.active_plan_code;
      }
    }
    const orderLoadIds = new Set();
    for (const trip of plan.trips || []) {
      for (const oid of trip.order_ids || []) orderLoadIds.add(oid);
      for (const pid of trip.pickup_ids || []) orderLoadIds.add(pid);
    }
    for (const o of this.state.freight_orders) {
      if (orderLoadIds.has(o.load_id) && o.status === 'In Progress') {
        o.status = 'Open';
      }
    }
    list.splice(idx, 1);
    this.save();
    return plan;
  }

  settleCompletedDispatches() {
    const nowSim = Number(this.state.sim_clock?.sim_time_min || 0);
    syncDriverRestResets(this.state, nowSim);
    if (!Array.isArray(this.state.active_dispatches) || this.state.active_dispatches.length === 0) return [];
    const stillActive = [];
    const settled = [];
    const nowIso = new Date().toISOString();

    for (const plan of this.state.active_dispatches) {
      // V7.3.0: Auto-promote due Scheduled dispatches into In Progress when pre-trip window begins
      if (plan.status === 'Scheduled') {
        const win = computePlanWindow(plan, nowSim);
        if (nowSim >= win.startMin - SCHEDULE_PRE_DISPATCH_BUFFER_MIN) {
          const tIds = new Set();
          const trIds = new Set();
          const dIds = new Set();
          for (const tr of plan.trips || []) {
            if (tr.tractor_unit_id != null) tIds.add(tr.tractor_unit_id);
            if (tr.trailer_unit_id != null) trIds.add(tr.trailer_unit_id);
            if (tr.driver_id != null) dIds.add(Number(tr.driver_id));
          }
          const tractorsFree = [...tIds].every((id) => {
            const u = this.state.equipment_units.find((x) => x.id === id);
            return u && u.status === 'Available';
          });
          const trailersFree = [...trIds].every((id) => {
            const u = this.state.equipment_units.find((x) => x.id === id);
            return u && u.status === 'Available';
          });
          const driversFree = [...dIds].every((id) => {
            const d = (this.state.drivers || []).find((x) => Number(x.id) === id);
            return d && d.status === 'Available';
          });
          if (tractorsFree && trailersFree && driversFree) {
            plan.status = 'In Progress';
            plan.delayed_start = false;
            plan.delayed_reason = null;
            // V7.3.4: If promoted late due to a prior run/maintenance, shift plan timestamps forward (no time teleport)
            const delayShift = Math.max(0, Math.round(nowSim - (win.startMin - SCHEDULE_PRE_DISPATCH_BUFFER_MIN)));
            if (delayShift > 0) {
              plan.start_at_min = Number(plan.start_at_min ?? win.startMin) + delayShift;
              if (plan.end_at_min != null) plan.end_at_min = Number(plan.end_at_min) + delayShift;
              for (const tr of plan.trips || []) {
                for (const k of ['pre_trip_start_min', 'pre_trip_end_min', 'load_start_min', 'start_min', 'arrive_min', 'end_min', 'post_trip_start_min', 'post_trip_end_min']) {
                  if (tr[k] != null && Number.isFinite(Number(tr[k]))) tr[k] = Number(tr[k]) + delayShift;
                }
                if (Array.isArray(tr.hos_rest_stops)) {
                  for (const rs of tr.hos_rest_stops) {
                    if (rs.start_min != null && Number.isFinite(Number(rs.start_min))) rs.start_min = Number(rs.start_min) + delayShift;
                    if (rs.end_min != null && Number.isFinite(Number(rs.end_min))) rs.end_min = Number(rs.end_min) + delayShift;
                  }
                }
              }
              for (const ts of plan.tractor_schedules || []) {
                if (ts.end_min != null) ts.end_min = Number(ts.end_min) + delayShift;
                for (const leg of ts.legs || []) {
                  for (const k of ['pre_trip_start_min', 'pre_trip_end_min', 'load_start_min', 'start_min', 'arrive_min', 'end_min', 'post_trip_start_min', 'post_trip_end_min']) {
                    if (leg[k] != null && Number.isFinite(Number(leg[k]))) leg[k] = Number(leg[k]) + delayShift;
                  }
                }
              }
              for (const os of plan.order_schedules || []) {
                if (os.eta_min != null) os.eta_min = Number(os.eta_min) + delayShift;
                if (os.delivery_min != null) os.delivery_min = Number(os.delivery_min) + delayShift;
                for (const leg of os.legs || []) {
                  for (const k of ['load_start_min', 'start_min', 'arrive_min', 'end_min']) {
                    if (leg[k] != null && Number.isFinite(Number(leg[k]))) leg[k] = Number(leg[k]) + delayShift;
                  }
                }
              }
            }
            for (const id of tIds) {
              const u = this.state.equipment_units.find((x) => x.id === id);
              if (u) {
                removeReservedWindow(u, plan.plan_code);
                u.status = 'In Transit';
                u.active_plan_code = plan.plan_code;
                const firstTr = (plan.trips || []).find((tr) => tr.tractor_unit_id === id);
                if (firstTr && firstTr.pre_trip_end_min != null) {
                  const ptMin = Number(firstTr.pre_trip_end_min);
                  u.last_pre_trip_sim_min = ptMin;
                  u.last_pre_trip_abs_day = Math.floor(ptMin / 1440);
                  u.last_pre_trip_driver_id = firstTr.driver_id ?? null;
                  u.last_pre_trip_trailer_id = firstTr.trailer_unit_id ?? null;
                }
              }
            }
            for (const id of trIds) {
              const u = this.state.equipment_units.find((x) => x.id === id);
              if (u) {
                removeReservedWindow(u, plan.plan_code);
                u.status = 'In Transit';
                u.active_plan_code = plan.plan_code;
              }
            }
            for (const id of dIds) {
              const d = (this.state.drivers || []).find((x) => Number(x.id) === id);
              if (d) {
                removeReservedWindow(d, plan.plan_code);
                d.status = 'Driving';
                d.active_plan_code = plan.plan_code;
              }
            }
          } else {
            plan.delayed_start = true;
            const blockers = [];
            for (const id of tIds) {
              const u = this.state.equipment_units.find((x) => x.id === id);
              if (u && u.status !== 'Available') blockers.push(`${u.unit_number} (${u.status})`);
            }
            for (const id of trIds) {
              const u = this.state.equipment_units.find((x) => x.id === id);
              if (u && u.status !== 'Available') blockers.push(`${u.unit_number} (${u.status})`);
            }
            for (const id of dIds) {
              const d = (this.state.drivers || []).find((x) => Number(x.id) === id);
              if (d && d.status !== 'Available') blockers.push(`${d.driver_code || d.name} (${d.status})`);
            }
            plan.delayed_reason = blockers.length > 0 ? `Waiting: ${blockers.join(', ')}` : 'Waiting for equipment/driver';
          }
        }
        stillActive.push(plan);
        continue;
      }

      const endAt = Number(plan.end_at_min ?? 0);
      if (nowSim + 1e-6 < endAt) {
        stillActive.push(plan);
        continue;
      }

      // Settle plan into dispatch_history (once!)
      const finalTractorTerm = new Map();
      const finalTrailerTerm = new Map();
      const loadedTankerIds = new Set();
      const lastCargoByTrailer = new Map();
      const dispatchedLoadIds = new Set();

      const sortedTrips = (plan.trips || []).slice().sort((a, b) => (a.end_min ?? 0) - (b.end_min ?? 0));
      for (const trip of sortedTrips) {
        for (const oid of trip.order_ids || []) dispatchedLoadIds.add(oid);
        const tripMiles = Math.max(0, Number((trip.empty_miles || 0) + (trip.loaded_miles || 0)) || 0);
        if (trip.tractor_unit_id != null) {
          finalTractorTerm.set(trip.tractor_unit_id, trip.destination_terminal);
          const trk = this.state.equipment_units.find((u) => u.id === trip.tractor_unit_id);
          if (trk && tripMiles > 0) {
            trk.odometer_miles = Math.round(((Number(trk.odometer_miles) || 0) + tripMiles) * 100) / 100;
          }
        }
        if (trip.trailer_unit_id != null) {
          finalTrailerTerm.set(trip.trailer_unit_id, trip.destination_terminal);
          const trl = this.state.equipment_units.find((u) => u.id === trip.trailer_unit_id);
          if (trl && tripMiles > 0) {
            trl.odometer_miles = Math.round(((Number(trl.odometer_miles) || 0) + tripMiles) * 100) / 100;
          }
          if (trl?.trailer_type === 'Reefer' && trip.leg_type === 'Loaded') {
            const driveMin = Math.max(0, Number(trip.drive_min ?? ((trip.arrive_min ?? 0) - (trip.start_min ?? 0))) || 0);
            const loadDockMin = (trip.load_start_min != null && trip.start_min != null)
              ? Math.max(0, Number(trip.start_min) - Number(trip.load_start_min))
              : 0;
            const unloadDockMin = (trip.arrive_min != null && trip.end_min != null)
              ? Math.max(0, Number(trip.end_min) - Number(trip.arrive_min))
              : Math.max(0, Number(trip.unload_min || 0));
            const totalHours = (driveMin + loadDockMin + unloadDockMin) / 60;
            const carriedOrds = (trip.order_ids || [])
              .map((oid) => this.state.freight_orders.find((o) => o.load_id === oid || o.id === oid))
              .filter(Boolean);
            const hasActiveCool = carriedOrds.some((o) => ['Chilled', 'Frozen'].includes(o.temp_mode));
            const factor = (carriedOrds.length > 0 && !hasActiveCool) ? 0.25 : 1.0;
            if (totalHours > 0) {
              trl.tru_engine_hours = Math.round(((Number(trl.tru_engine_hours) || 0) + totalHours * factor) * 100) / 100;
            }
          }
          if (trl?.trailer_type === 'Tanker' && trip.leg_type === 'Loaded') {
            loadedTankerIds.add(trl.id);
            const firstOrd = (trip.order_ids || [])
              .map((oid) => this.state.freight_orders.find((o) => o.load_id === oid || o.id === oid))
              .find(Boolean);
            if (firstOrd?.commodity) lastCargoByTrailer.set(trl.id, firstOrd.commodity);
          }
        }
      }

      for (const [id, dest] of finalTractorTerm.entries()) {
        const u = this.state.equipment_units.find((x) => x.id === id);
        if (!u) continue;
        this.state.location_history.push({
          id: this.state.next_ids.history++,
          equipment_unit_id: u.id,
          unit_number: u.unit_number,
          consist_id: null,
          from_terminal: u.current_terminal,
          to_terminal: dest,
          reason: plan.is_manual_reposition ? 'reposition' : 'dispatch',
          notes: `Completed ${plan.plan_code} (${plan.plan_kind})`,
          changed_at: nowIso
        });
        u.current_terminal = dest;
        u.status = 'Available';
        delete u.active_plan_code;
      }

      for (const [id, dest] of finalTrailerTerm.entries()) {
        const u = this.state.equipment_units.find((x) => x.id === id);
        if (!u) continue;
        this.state.location_history.push({
          id: this.state.next_ids.history++,
          equipment_unit_id: u.id,
          unit_number: u.unit_number,
          consist_id: null,
          from_terminal: u.current_terminal,
          to_terminal: dest,
          reason: plan.is_manual_reposition ? 'reposition' : 'dispatch',
          notes: `Completed ${plan.plan_code} (${plan.plan_kind})`,
          changed_at: nowIso
        });
        u.current_terminal = dest;
        u.status = 'Available';
        delete u.active_plan_code;
        if (loadedTankerIds.has(u.id)) {
          u.tank_clean_status = 'Dirty';
          if (lastCargoByTrailer.has(u.id)) u.last_cargo_commodity = lastCargoByTrailer.get(u.id);
        }
      }

      for (const ord of this.state.freight_orders) {
        if (dispatchedLoadIds.has(ord.load_id)) {
          ord.status = 'Completed';
          delete ord.active_plan_code;
        }
      }

      // V7.1.0: Release drivers, move to destination, and apply exact end-of-leg HOS state
      const drvStats = new Map();
      for (const trip of sortedTrips) {
        if (trip.driver_id == null) continue;
        if (!drvStats.has(trip.driver_id)) {
          drvStats.set(trip.driver_id, { dest: trip.destination_terminal, driveMin: 0, onDutyMin: 0, endHos: null });
        }
        const st = drvStats.get(trip.driver_id);
        st.dest = trip.destination_terminal || st.dest;
        if (trip.hos_end_snapshot) st.endHos = trip.hos_end_snapshot;
        const dMin = Math.max(0, Math.round(Number(trip.drive_min ?? ((trip.arrive_min ?? 0) - (trip.start_min ?? 0))) || 0));
        const totalMin = Math.max(dMin, Math.round(Number((trip.end_min ?? 0) - (trip.load_start_min ?? trip.start_min ?? 0)) || dMin));
        st.driveMin += dMin;
        st.onDutyMin += totalMin;
      }
      for (const d of this.state.drivers || []) {
        const st = drvStats.get(d.id);
        if (!st && d.active_plan_code !== plan.plan_code) continue;
        if (st) {
          d.current_terminal = st.dest || d.current_terminal;
          if (st.endHos) {
            d.hos_drive_used_min = st.endHos.hos_drive_used_min;
            d.hos_window_used_min = st.endHos.hos_window_used_min;
            d.hos_since_break_min = st.endHos.hos_since_break_min;
            d.hos_cycle_days = [...st.endHos.hos_cycle_days];
            d.hos_last_cycle_day = st.endHos.hos_last_cycle_day ?? Math.max(0, Math.floor(nowSim / 1440));
            rollDriverCycleDays(d, nowSim);
          } else {
            d.hos_drive_used_min = Math.round((Number(d.hos_drive_used_min) || 0) + st.driveMin);
            d.hos_window_used_min = Math.round((Number(d.hos_window_used_min) || 0) + st.onDutyMin);
            d.hos_since_break_min = Math.round((Number(d.hos_since_break_min) || 0) + st.driveMin);
            if (!Array.isArray(d.hos_cycle_days) || d.hos_cycle_days.length !== 8) d.hos_cycle_days = [0, 0, 0, 0, 0, 0, 0, 0];
            d.hos_cycle_days[0] = Math.round((Number(d.hos_cycle_days[0]) || 0) + st.onDutyMin);
          }

          const cycleUsed = getCycleUsedMin(d);
          if (cycleUsed >= HOS_CYCLE_LIMIT_MIN) {
            d.hos_rest_until_min = nowSim + HOS_RESTART_MIN;
            d.hos_rest_reason = '34h Restart';
            d.hos_rest_location = `Terminal ${d.current_terminal}`;
            d.status = 'Resting';
          } else if (d.hos_drive_used_min >= HOS_MAX_DRIVE_MIN || d.hos_window_used_min >= HOS_MAX_WINDOW_MIN) {
            d.hos_rest_until_min = nowSim + HOS_REST_RESET_MIN;
            d.hos_rest_reason = '10h Off-Duty';
            d.hos_rest_location = `Terminal ${d.current_terminal}`;
            d.status = 'Resting';
          } else {
            d.status = 'Available';
          }
        } else {
          d.status = 'Available';
        }
        delete d.active_plan_code;
      }

      plan.status = 'Completed';
      plan.completed_at = nowIso;
      this.state.dispatch_history.unshift(plan);
      settled.push(plan);
    }

    this.state.active_dispatches = stillActive;
    return settled;
  }
}
