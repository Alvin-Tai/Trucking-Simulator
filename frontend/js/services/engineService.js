/**
 * Public entry point for the pure JavaScript dispatch engine.
 * Re-exports modular sub-components under ./engine/ to preserve all existing imports.
 */
export {
  calculateTripCost,
  FEDERAL_MAX_GCWR_LBS,
  DEDICATED_TRAILER_TYPES,
  isDedicatedOrder,
  effectiveMaxPayloadLbs,
  canLoadOrder,
  allocateOrders,
  DEFAULT_AVG_SPEED_MPH,
  resolveLegDriveMinutes,
  DEFAULT_DAY_CAB_MAX_MILES,
  DEFAULT_DAY_CAB_HARD_MAX_MILES,
  DEFAULT_DAY_CAB_RETURN_HOME_THRESHOLD_MI,
  DEFAULT_DAY_CAB_HOTEL_FEE_USD,
  DEFAULT_DAY_CAB_SHORT_RECOVERY_MILES,
  DEFAULT_DAY_CAB_SHORT_RECOVERY_RATE_USD_PER_MI,
  calcManualRepositionRecoveryCost,
  calcDayCabHotelFee,
  DEFAULT_LATE_PENALTY_USD,
  DEFAULT_BASE_DOCK_MINUTES,
  DEFAULT_MINUTES_PER_PALLET,
  DEFAULT_DROP_HOOK_MINUTES,
  DEFAULT_LIQUID_PUMP_RATE_GPM,
  DEFAULT_TANKER_RATE_PER_LB_MILE,
  calcDockMinutes,
  findPhysicallyInfeasibleOrders,
  isDayCabRangeOk,
  formatMinutes
} from './engine/costRules.js';

export { evaluateDispatchSequence } from './engine/optimizer.js';

export {
  compareDispatchPlans,
  annotatePlanWithTiming,
  buildTractorTerminalStops,
  evaluateManualRepositionPlan
} from './engine/timing.js';
