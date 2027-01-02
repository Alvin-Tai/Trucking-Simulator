import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoutingService } from '../frontend/js/services/routingService.js';
import { calculateTripCost,
  canLoadOrder,
  allocateOrders,
  effectiveMaxPayloadLbs,
  evaluateDispatchSequence,
  resolveLegDriveMinutes, formatMinutes, compareDispatchPlans, calcDockMinutes, findPhysicallyInfeasibleOrders, annotatePlanWithTiming, buildTractorTerminalStops, evaluateManualRepositionPlan, calcDayCabHotelFee, calcManualRepositionRecoveryCost } from '../frontend/js/services/engineService.js';
import { StoreRepository } from '../frontend/js/repositories/storeRepo.js';
import { formatSimClock, getLiveUnitActivity, findNextEventMin, canCancelActiveDispatch, buildSimDayOptions, simAbsMinFromDayHour } from '../frontend/js/services/clockService.js';
import { RoadGraphService } from '../frontend/js/services/roadGraphService.js';
import { advanceRoadworkTo, applyRoadworkToGraph, collectProtectedEdgeIds, exportRoadworkSnapshot, getRoadworkSummary, getUpstreamSpillbackSet } from '../frontend/js/services/roadworkService.js';
import { getTrafficPeriod, advanceTrafficTo, exportTrafficSnapshot, applyTrafficSnapshot, getTrafficSummary, worseTrafficState } from '../frontend/js/services/trafficService.js';
import { DEDICATED_TRAILER_TYPES, isDedicatedOrder } from '../frontend/js/services/engineService.js';
import { getRateForTrailerType, generateLoadOffer, syncLoadBoardState, LTL_RATE_MULTIPLIER, LTL_MIN_CHARGE_USD, CA_FREIGHT_CORRIDORS } from '../frontend/js/services/loadBoardService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const loadJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const terminals = loadJson('data/terminals_ca.json');
const matrix = loadJson('data/mileage_ca_matrix.json');
const vehicleIndex = loadJson('data/vehicles/index.json');
const catalog = vehicleIndex.models.map((rel) => loadJson(path.join('data/vehicles', rel)));
const defaultSettings = loadJson('data/default_settings.json');

// Mock localStorage for Node.js tests
globalThis.localStorage = {
  _map: new Map(),
  getItem(k) { return this._map.get(k) || null; },
  setItem(k, v) { this._map.set(k, v); }
};

function testRoutingService() {
  const routing = new RoutingService(matrix);
  assert.equal(routing.getDistance('LA', 'SF').distance_miles, 383.5);
  assert.equal(routing.getDistance('SF', 'LA').distance_miles, 383.5);
  assert.equal(routing.getDistance('LA', 'SD').distance_miles, 120.8);
  assert.equal(routing.getDistance('SAC', 'FRS').distance_miles, 169.6);
  assert.throws(() => routing.getDistance('LA', 'NYC'), /Straight-line fallback is strictly disabled/);
  console.log('[PASS] testRoutingService');
}

function testProfitAndSnapshotImmutability() {
  const econ = calculateTripCost({
    weight_lbs: 40000, loaded_miles: 383.5, empty_miles: 120.8,
    rate_per_lb_mile: 0.00010, driver_cpm: 0.65, diesel_price: 3.80, tractor_mpg: 5.9
  });
  const totalMiles = 504.3;
  assert.equal(econ.revenue_usd, 1534);
  assert.equal(econ.driver_cost_usd, Math.round(totalMiles * 0.65 * 100) / 100);
  assert.equal(econ.fuel_cost_usd, Math.round((totalMiles / 5.9 * 3.80) * 100) / 100);
  console.log('[PASS] testProfitAndSnapshotImmutability');
}

function testTrailerAllocationConstraints() {
  const trailer = {
    id: 2, unit_number: 'TRL-001', current_terminal: 'LA', status: 'Available',
    trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26,
    used_weight_lbs: 0, used_volume_cuft: 0, used_pallets: 0
  };
  assert.equal(canLoadOrder(trailer, { origin_terminal: 'LA', required_trailer_type: 'Dry Van', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 10 }).ok, true);
  assert.equal(canLoadOrder(trailer, { origin_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 1000, volume_cuft: 100, pallet_count: 1 }).ok, false);
  assert.equal(canLoadOrder(trailer, { origin_terminal: 'LA', required_trailer_type: 'Reefer', weight_lbs: 1000, volume_cuft: 100, pallet_count: 1 }).ok, false);
  assert.equal(canLoadOrder(trailer, { origin_terminal: 'LA', required_trailer_type: 'Dry Van', weight_lbs: 60000, volume_cuft: 1000, pallet_count: 10 }).ok, false);
  assert.equal(canLoadOrder(trailer, { origin_terminal: 'LA', required_trailer_type: 'Dry Van', weight_lbs: 1000, volume_cuft: 4500, pallet_count: 10 }).ok, false);
  assert.equal(canLoadOrder(trailer, { origin_terminal: 'LA', required_trailer_type: 'Dry Van', weight_lbs: 1000, volume_cuft: 1000, pallet_count: 27 }).ok, false);

  const orders = [
    { id: 1, load_id: 'LD-1', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 18000, volume_cuft: 1200, pallet_count: 8 },
    { id: 2, load_id: 'LD-2', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 15000, volume_cuft: 1100, pallet_count: 8 }
  ];
  const allocRes = allocateOrders(orders, [trailer]);
  assert.equal(allocRes.allocations.length, 2);
  assert.equal(allocRes.allocations[0].trailer_unit_id, allocRes.allocations[1].trailer_unit_id);
  console.log('[PASS] testTrailerAllocationConstraints');
}

function testFleetAndConsistCollectiveMove() {
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const renamed = repo.updateUnitNumber(1, 'CA-101');
  assert.equal(renamed.unit_number, 'CA-101');
  assert.throws(() => repo.updateUnitNumber(2, 'CA-101'), /already in use/);
  assert.throws(() => repo.updateUnitNumber(2, '   '), /cannot be empty/);

  repo.state.consists.push({ id: 1, name: 'Test-Consist-1', status: 'Active', member_ids: [1, 2] });
  repo.overrideUnitLocation(1, 'SF', 'Test collective move');
  assert.equal(repo.state.equipment_units.find((u) => u.id === 1).current_terminal, 'SF');
  assert.equal(repo.state.equipment_units.find((u) => u.id === 2).current_terminal, 'SF');
  assert.throws(() => repo.archiveUnit(1), /Disband consist first/);
  console.log('[PASS] testFleetAndConsistCollectiveMove');
}

function testDeleteOpenOrderAndBlockCompleted() {
  globalThis.localStorage._map.clear();
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const overCap = repo.addOrder({
    load_id: 'LD-OVERCAP', commodity: 'Overweight Steel', required_trailer_type: 'Dry Van',
    origin_terminal: 'LA', destination_terminal: 'SF', weight_lbs: 90000, volume_cuft: 1000,
    pallet_count: 10, road_distance_miles: 383.5, rate_per_lb_mile: 0.00010, revenue_usd: 3451.50
  });
  assert.equal(repo.deleteOrder(overCap.id).load_id, 'LD-OVERCAP');
  assert.equal(repo.state.freight_orders.length, 0);

  const doneOrd = repo.addOrder({
    load_id: 'LD-DONE', commodity: 'Boxes', required_trailer_type: 'Dry Van',
    origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 5000, volume_cuft: 300,
    pallet_count: 2, road_distance_miles: 120.8, rate_per_lb_mile: 0.00010, revenue_usd: 60.40
  });
  doneOrd.status = 'Completed';
  assert.throws(() => repo.deleteOrder(doneOrd.id), /Only Open orders can be removed/);
  console.log('[PASS] testDeleteOpenOrderAndBlockCompleted');
}

function testExplicitBobtailLegGeneration() {
  const routing = new RoutingService(matrix);
  const orders = [
    { id: 1, load_id: 'LD-0002', origin_terminal: 'SF', destination_terminal: 'SAC', required_trailer_type: 'Dry Van', weight_lbs: 50000, volume_cuft: 1500, pallet_count: 10, revenue_usd: 466.50 },
    { id: 2, load_id: 'LD-0004', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 20000, volume_cuft: 1500, pallet_count: 10, revenue_usd: 767.00 }
  ];
  const tractors = [{ id: 1, unit_number: 'TRK-001', current_terminal: 'SF', status: 'Available', mpg: 5.9 }];
  const trailers = [
    { id: 2, unit_number: 'TRL-001', current_terminal: 'SF', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 },
    { id: 3, unit_number: '001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });
  assert.ok(plan.trips.some((t) => t.leg_type === 'Bobtail' && t.trailer_unit_id === null));
  console.log('[PASS] testExplicitBobtailLegGeneration');
}

function testMultiStopConsolidationBeatsSplit() {
  const routing = new RoutingService(matrix);
  const orders = [
    { id: 1, load_id: 'LD-0008', origin_terminal: 'LA', destination_terminal: 'SAC', required_trailer_type: 'Dry Van', weight_lbs: 2, volume_cuft: 1, pallet_count: 1, revenue_usd: 0.08 },
    { id: 2, load_id: 'LD-0009', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 30000, volume_cuft: 2000, pallet_count: 16, revenue_usd: 1150.50 }
  ];
  const tractors = [{ id: 1, unit_number: 'T01', current_terminal: 'SF', status: 'Available', mpg: 5.9 }];
  const trailers = [
    { id: 2, unit_number: 'D001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 },
    { id: 3, unit_number: 'D002', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });
  assert.equal(plan.trips.length, 3);
  assert.ok(plan.total_estimated_profit_usd > 0, `Expected positive profit, got ${plan.total_estimated_profit_usd}`);
  console.log(`[PASS] testMultiStopConsolidationBeatsSplit (profit=$${plan.total_estimated_profit_usd})`);
}

function testEmptyTrailerRepositioningTwoLegs() {
  const routing = new RoutingService(matrix);
  const orders = [
    { id: 1, load_id: 'LD-REPO', origin_terminal: 'SAC', destination_terminal: 'FRS', required_trailer_type: 'Dry Van', weight_lbs: 25000, volume_cuft: 1200, pallet_count: 10, revenue_usd: 424.00 }
  ];
  const tractors = [{ id: 1, unit_number: 'T01', current_terminal: 'SF', status: 'Available', mpg: 5.9 }];
  const trailers = [
    { id: 2, unit_number: 'D001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });
  assert.equal(plan.trips.length, 3);
  assert.equal(plan.trips[0].leg_type, 'Bobtail');
  assert.equal(plan.trips[1].leg_type, 'Empty');
  assert.equal(plan.trips[2].leg_type, 'Loaded');
  console.log('[PASS] testEmptyTrailerRepositioningTwoLegs');
}

function testInboundTrailerReservationReuse() {
  const routing = new RoutingService(matrix);
  const orders = [
    { id: 1, load_id: 'LD-1', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 10, revenue_usd: 767.00 },
    { id: 2, load_id: 'LD-2', origin_terminal: 'SF', destination_terminal: 'SAC', required_trailer_type: 'Dry Van', weight_lbs: 15000, volume_cuft: 800, pallet_count: 8, revenue_usd: 139.95 }
  ];
  const tractors = [{ id: 1, unit_number: 'T01', current_terminal: 'LA', status: 'Available', mpg: 5.9 }];
  const trailers = [
    { id: 2, unit_number: 'D001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });
  assert.equal(plan.trips.length, 2);
  assert.equal(plan.trips[0].leg_type, 'Loaded');
  assert.equal(plan.trips[1].leg_type, 'Loaded');
  console.log('[PASS] testInboundTrailerReservationReuse');
}

function testPdpEnRoutePickupWhilePartiallyLoaded() {
  const routing = new RoutingService(matrix);
  // Partially loaded LA->SF leaves room for mid-route pickup at FRS->SF on the same trailer!
  // Total combined weight = 32k <= 52.6k, vol = 2900 <= 4066, pallets = 17 <= 26
  const orders = [
    { id: 1, load_id: 'LD-A', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 20000, volume_cuft: 1500, pallet_count: 10, revenue_usd: 767.00 },
    { id: 2, load_id: 'LD-B', origin_terminal: 'FRS', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 12000, volume_cuft: 1400, pallet_count: 7, revenue_usd: 221.04 }
  ];
  const tractors = [{ id: 1, unit_number: 'T01', current_terminal: 'LA', status: 'Available', mpg: 5.9 }];
  const trailers = [
    { id: 2, unit_number: 'D001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });

  // PDP route: #1 LA -> FRS (220.2 mi, 20k lbs), #2 FRS -> SF (184.2 mi, 32k lbs, drops both!)
  assert.equal(plan.trips.length, 2);
  assert.equal(plan.trips[0].origin_terminal, 'LA');
  assert.equal(plan.trips[0].destination_terminal, 'FRS');
  assert.equal(plan.trips[1].origin_terminal, 'FRS');
  assert.equal(plan.trips[1].destination_terminal, 'SF');
  assert.equal(plan.trips[1].weight_lbs, 32000);
  console.log(`[PASS] testPdpEnRoutePickupWhilePartiallyLoaded (profit=$${plan.total_estimated_profit_usd})`);
}

function testPdpDropThenPickupFreesSpace() {
  const routing = new RoutingService(matrix);
  // A (LA->FRS): 35k lbs / 2800 cuft / 18 plt
  // B (FRS->SF): 35k lbs / 2800 cuft / 18 plt
  // Together would exceed capacity (70k lbs / 5600 cuft / 36 plt),
  // but unloading A at FRS frees the trailer for B!
  const orders = [
    { id: 1, load_id: 'LD-DROP', origin_terminal: 'LA', destination_terminal: 'FRS', required_trailer_type: 'Dry Van', weight_lbs: 35000, volume_cuft: 2800, pallet_count: 18, revenue_usd: 770.70 },
    { id: 2, load_id: 'LD-PICK', origin_terminal: 'FRS', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 35000, volume_cuft: 2800, pallet_count: 18, revenue_usd: 644.70 }
  ];
  const tractors = [{ id: 1, unit_number: 'T01', current_terminal: 'LA', status: 'Available', mpg: 5.9 }];
  const trailers = [
    { id: 2, unit_number: 'D001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });

  assert.equal(plan.trips.length, 2);
  assert.equal(plan.trips[0].origin_terminal, 'LA');
  assert.equal(plan.trips[0].destination_terminal, 'FRS');
  assert.equal(plan.trips[1].origin_terminal, 'FRS');
  assert.equal(plan.trips[1].destination_terminal, 'SF');
  assert.equal(plan.trips[1].weight_lbs, 35000);
  console.log('[PASS] testPdpDropThenPickupFreesSpace');
}


function testJointTractorTrailerSelection() {
  const routing = new RoutingService(matrix);
  // Order: FRS -> SF (184.2 mi)
  // Tractor T01 is at SD.
  // Trailer D-CLOSE (at LA): Bobtail SD->LA (120.8) + Empty LA->FRS (220.2) = 341.0 mi
  // Trailer D-FAR   (at SD): Bobtail SD->SD (0.0)   + Empty SD->FRS (339.9) = 339.9 mi
  // Joint (tractor, trailer) selection picks D-FAR (SD) even though D-CLOSE (LA) is closer to FRS!
  const orders = [
    { id: 1, load_id: 'LD-JT', origin_terminal: 'FRS', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 20000, volume_cuft: 1200, pallet_count: 10, revenue_usd: 368.40 }
  ];
  const tractors = [
    { id: 1, unit_number: 'T01', current_terminal: 'SD', status: 'Available', mpg: 5.9 }
  ];
  const trailers = [
    { id: 2, unit_number: 'D-CLOSE', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 },
    { id: 3, unit_number: 'D-FAR', current_terminal: 'SD', status: 'Available', trailer_type: 'Dry Van', max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });
  assert.equal(plan.allocations[0].trailer_unit_number, 'D-FAR');
  assert.equal(plan.trips.length, 2);
  assert.equal(plan.trips[0].leg_type, 'Empty');
  assert.equal(plan.trips[0].origin_terminal, 'SD');
  assert.equal(plan.trips[0].destination_terminal, 'FRS');
  console.log('[PASS] testJointTractorTrailerSelection');
}


function testDealerCatalogWabashEntry() {
  const util = catalog.find((m) => m.model_code === 'TRL-UTIL-4000DX-53-DV');
  const wabash = catalog.find((m) => m.model_code === 'TRL-WAB-DURA-2018-53-DV');
  assert.ok(util, 'Utility 4000D-X missing');
  assert.ok(wabash, 'Wabash DuraPlate missing');
  assert.equal(util.model_note, undefined, 'Utility model_note should be removed');
  assert.deepEqual(Object.keys(wabash.specs), Object.keys(util.specs), 'Wabash specs keys should match Utility specs keys');
  assert.equal(wabash.year, 2018);
  assert.equal(wabash.specs.gvwr_lbs, 68000);
  assert.equal(wabash.specs.max_payload_lbs, 54400);
  console.log('[PASS] testDealerCatalogWabashEntry');
}


function testFederalGcwr80000Limit() {
  const routing = new RoutingService(matrix);
  const cascadia = { id: 1, unit_number: 'T01', current_terminal: 'LA', status: 'Available', mpg: 5.9, curb_weight_lbs: 16800, gcwr_lbs: 80000 };
  const utility = { id: 2, unit_number: 'UTIL-1', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 };
  const wabash = { id: 3, unit_number: 'WAB-1', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 };

  // Legal highway cargo caps: Utility = 50,820 lbs, Wabash = 49,600 lbs
  assert.equal(effectiveMaxPayloadLbs(utility, cascadia), 50820);
  assert.equal(effectiveMaxPayloadLbs(wabash, cascadia), 49600);

  // 50,000 lbs fits legally on Utility but NOT on heavier Wabash despite Wabash's 68,000 lb GVWR
  const ord50k = { id: 1, load_id: 'LD-50K', origin_terminal: 'LA', destination_terminal: 'SF', required_trailer_type: 'Dry Van', weight_lbs: 50000, volume_cuft: 2000, pallet_count: 16, revenue_usd: 1917.50 };
  assert.equal(canLoadOrder(utility, ord50k, cascadia).ok, true);
  assert.equal(canLoadOrder(wabash, ord50k, cascadia).ok, false);

  const plan50k = evaluateDispatchSequence({
    orders: [ord50k], tractorsInput: [cascadia], trailersInput: [wabash, utility],
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  });
  assert.equal(plan50k.allocations[0].trailer_unit_number, 'UTIL-1');

  // 51,000 lbs exceeds 80,000 lb federal GCWR for BOTH trailers
  const ord51k = { ...ord50k, load_id: 'LD-51K', weight_lbs: 51000 };
  assert.throws(() => evaluateDispatchSequence({
    orders: [ord51k], tractorsInput: [cascadia], trailersInput: [wabash, utility],
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: { ...defaultSettings, diesel_price_usd_per_gal: 3.80 }
  }), /80,000 lb federal GCWR/);

  console.log('[PASS] testFederalGcwr80000Limit');
}


function testVehicleFolderStructureAndCabType() {
  const cascadia = catalog.find((m) => m.model_code === 'TRAC-FL-CAS-2018-DC');
  const wabash = catalog.find((m) => m.model_code === 'TRL-WAB-DURA-2018-53-DV');
  const utility = catalog.find((m) => m.model_code === 'TRL-UTIL-4000DX-53-DV');
  assert.ok(cascadia && wabash && utility);
  assert.equal(cascadia.cab_type, 'Day Cab');
  assert.equal(wabash.specs.msrp_usd, 41000);
  assert.equal(utility.specs.msrp_usd, 42000);
  console.log('[PASS] testVehicleFolderStructureAndCabType');
}

function testDispatchAndHistorySnapshot() {
  globalThis.localStorage._map.clear();
  const routing = new RoutingService(matrix);
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const ord = repo.addOrder({
    load_id: 'LD-TEST-1', commodity: 'Electronics', required_trailer_type: 'Dry Van',
    origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 30000, volume_cuft: 1800,
    pallet_count: 14, road_distance_miles: 120.8, rate_per_lb_mile: 0.00010, revenue_usd: 362.40
  });
  const plan = evaluateDispatchSequence({
    orders: [ord],
    tractorsInput: repo.state.equipment_units.filter((u) => u.category === 'tractor'),
    trailersInput: repo.state.equipment_units.filter((u) => u.category === 'trailer'),
    distanceLookup: (a, b) => routing.getDistance(a, b),
    settings: repo.state.settings
  });
  const saved = repo.recordCompletedDispatch(plan);
  // V2.5.0: Day Cab returns home via paid Bobtail when LA->SD (120.8 mi) <= 150 mi threshold; trailer stays at SD
  assert.equal(repo.state.equipment_units.find((u) => u.category === 'tractor').current_terminal, 'LA');
  assert.equal(repo.state.equipment_units.find((u) => u.category === 'trailer').current_terminal, 'SD');
  const oldProfit = saved.total_estimated_profit_usd;
  repo.updateSettings({ diesel_price_usd_per_gal: 9.99, driver_cpm_usd: 5.00 });
  assert.equal(repo.state.dispatch_history[0].total_estimated_profit_usd, oldProfit);
  const backup = repo.exportBackupJson();
  const repo2 = new StoreRepository({ terminals, catalog, defaultSettings });
  repo2.importBackupJson(backup);
  assert.equal(repo2.state.dispatch_history[0].total_estimated_profit_usd, oldProfit);
  console.log('[PASS] testDispatchAndHistorySnapshot');
}

testRoutingService();
testProfitAndSnapshotImmutability();
testTrailerAllocationConstraints();
testFleetAndConsistCollectiveMove();
testDeleteOpenOrderAndBlockCompleted();
testExplicitBobtailLegGeneration();
testMultiStopConsolidationBeatsSplit();
testEmptyTrailerRepositioningTwoLegs();
testInboundTrailerReservationReuse();
testPdpEnRoutePickupWhilePartiallyLoaded();
testPdpDropThenPickupFreesSpace();
testJointTractorTrailerSelection();
testDealerCatalogWabashEntry();
testFederalGcwr80000Limit();
testVehicleFolderStructureAndCabType();
testDispatchAndHistorySnapshot();
function testV2TimingAndDualSchedules() {
  // Verify defaultSettings avg_speed_mph is 45 mph (CA conservative effective speed)
  assert.equal(defaultSettings.avg_speed_mph, 45);
  assert.equal(formatMinutes(511), '8h 31m');
  assert.equal(formatMinutes(-151), '-2h 31m');

  const tractors = [
    { id: 1, unit_number: 'TRK-001', current_terminal: 'LA', status: 'Available', mpg: 5.9, curb_weight_lbs: 16800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 2, unit_number: 'TRL-001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const dist = (a, b) => new RoutingService(matrix).getDistance(a, b);

  // 1. LA -> SF (383.5 mi) at 45 mph = 511 min (8h 31m), due 9h (540 min) -> On Time (+29 min slack)
  const onTimePlan = evaluateDispatchSequence({
    orders: [
      { id: 1, load_id: 'LD-T1', origin_terminal: 'LA', destination_terminal: 'SF', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 8, required_trailer_type: 'Dry Van', due_in_hours: 9 }
    ],
    tractorsInput: tractors,
    trailersInput: trailers,
    distanceLookup: dist,
    settings: { ...defaultSettings, avg_speed_mph: 45, base_dock_minutes: 0, minutes_per_pallet: 0, drop_hook_minutes: 0, pre_trip_minutes: 0, late_penalty_usd_per_order: 0 }
  });
  assert.equal(onTimePlan.solver_status, 'Optimal');
  assert.equal(onTimePlan.trips[0].drive_min, 511);
  assert.equal(onTimePlan.late_order_count, 0);
  assert.equal(onTimePlan.order_schedules.length, 1);
  assert.equal(onTimePlan.order_schedules[0].slack_min, 29);
  assert.equal(onTimePlan.order_schedules[0].status, 'On Time');
  assert.equal(onTimePlan.tractor_schedules.length, 1);
  assert.equal(onTimePlan.tractor_schedules[0].legs.length, 1);

  // 2. Tight deadline 6h (360 min) -> Best Found (With Late Orders), late by 151 min
  const latePlan = evaluateDispatchSequence({
    orders: [
      { id: 1, load_id: 'LD-T2', origin_terminal: 'LA', destination_terminal: 'SF', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 8, required_trailer_type: 'Dry Van', due_in_hours: 6 }
    ],
    tractorsInput: tractors,
    trailersInput: trailers,
    distanceLookup: dist,
    settings: { ...defaultSettings, avg_speed_mph: 45, base_dock_minutes: 0, minutes_per_pallet: 0, drop_hook_minutes: 0, pre_trip_minutes: 0, late_penalty_usd_per_order: 0 }
  });
  assert.equal(latePlan.solver_status, 'Best Found (With Late Orders)');
  assert.equal(latePlan.late_order_count, 1);
  assert.equal(latePlan.total_late_min, 151);
  assert.equal(latePlan.order_schedules[0].status, 'Late');
  assert.equal(latePlan.order_schedules[0].slack_min, -151);

  // 3. V3.0.0 comparator prefers higher net profit (after late penalty) over avoiding a late order at higher cost
  const cmpOnTime = { total_late_min: 0, late_order_count: 0, total_estimated_profit_usd: 100 };
  const cmpLate = { total_late_min: 10, late_order_count: 1, total_estimated_profit_usd: 9999 };
  assert.ok(compareDispatchPlans(cmpLate, cmpOnTime) < 0);

  // 4. Schema v2 -> v3 migration backfills avg_speed_mph=45 and due_in_hours=24 non-destructively
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  const migrated = repo.migrateIfNeeded({
    schema_version: 2,
    settings: { hq_terminal_code: 'LA', diesel_price_usd_per_gal: 4.1, driver_cpm_usd: 0.65, default_rate_per_lb_mile: 0.0001 },
    equipment_units: [{ id: 1, category: 'tractor', model_code: 'FC-2018-DC', status: 'Available' }],
    freight_orders: [{ id: 1, load_id: 'LD-OLD', origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 10000, status: 'Open' }]
  });
  assert.equal(migrated.schema_version, 22);
  assert.equal(migrated.settings.avg_speed_mph, 45);
  assert.equal(migrated.settings.diesel_price_usd_per_gal, 4.1);
  assert.equal(migrated.freight_orders[0].due_in_hours, 24);
  assert.equal(migrated.equipment_units[0].available_at_min, 0);

  console.log('[PASS] testV2TimingAndDualSchedules');
}

function testV201ParallelTimeAwareUsesIdleTractor() {
  const tractors = [
    { id: 1, unit_number: 'T01', current_terminal: 'SF', status: 'Available', mpg: 5.9, curb_weight_lbs: 16800, gcwr_lbs: 80000 },
    { id: 4, unit_number: 'T02', current_terminal: 'SF', status: 'Available', mpg: 5.9, curb_weight_lbs: 16800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 3, unit_number: 'D001', current_terminal: 'SD', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 },
    { id: 2, unit_number: 'D002', current_terminal: 'SF', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 },
    { id: 5, unit_number: 'D003', current_terminal: 'SF', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 }
  ];
  const orders = [
    { id: 1, load_id: 'LD-0049', origin_terminal: 'SF', destination_terminal: 'SD', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 10, required_trailer_type: 'Dry Van', due_in_hours: 8 },
    { id: 2, load_id: 'LD-0047', origin_terminal: 'LA', destination_terminal: 'SF', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 10, required_trailer_type: 'Dry Van', due_in_hours: 24 },
    { id: 3, load_id: 'LD-0048', origin_terminal: 'LA', destination_terminal: 'FRS', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 10, required_trailer_type: 'Dry Van', due_in_hours: 15 }
  ];
  const dist = (a, b) => new RoutingService(matrix).getDistance(a, b);
  const res = evaluateDispatchSequence({ orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: { ...defaultSettings, avg_speed_mph: 45, base_dock_minutes: 0, minutes_per_pallet: 0, drop_hook_minutes: 0, pre_trip_minutes: 0, late_penalty_usd_per_order: 1000 } });
  // Under economic-first ranking (V3.0.0), when penalty ($1,000) exceeds extra empty-move cost, BOTH tractors dispatch in parallel
  assert.equal(res.tractor_schedules.length, 2);
  assert.equal(res.late_order_count, 1);
  assert.equal(res.total_late_min, 192);
  const ld48 = res.order_schedules.find((o) => o.load_id === 'LD-0048');
  const ld47 = res.order_schedules.find((o) => o.load_id === 'LD-0047');
  assert.equal(ld48.status, 'On Time');
  assert.equal(ld47.status, 'On Time');
  console.log('[PASS] testV201ParallelTimeAwareUsesIdleTractor');
}

testV2TimingAndDualSchedules();
function testV210SleeperCatalogAndDayCabRangeLimit() {
  // 1. CA Dec 2026 default diesel price and Day Cab 300 mi limit
  assert.equal(defaultSettings.diesel_price_usd_per_gal, 6.50);
  assert.equal(defaultSettings.day_cab_max_miles, undefined);
  assert.equal(defaultSettings.day_cab_hard_max_miles, 450);

  // 2. 2016 Freightliner Cascadia Evolution (72" Sleeper) loaded from data/vehicles/
  const sleeperModel = catalog.find((m) => m.model_code === 'TRAC-FL-CAS-2016-SL');
  assert.ok(sleeperModel);
  assert.equal(sleeperModel.cab_type, 'Sleeper');
  assert.equal(sleeperModel.specs.curb_weight_lbs, 19500);
  assert.equal(sleeperModel.specs.mpg, 6.3);
  assert.equal(sleeperModel.specs.msrp_usd, 145000);

  const dist = (a, b) => new RoutingService(matrix).getDistance(a, b);
  const trailers = [
    { id: 10, unit_number: 'D001', current_terminal: 'LA', status: 'Available', trailer_type: 'Dry Van', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const dayCab = { id: 1, unit_number: 'DC-1', current_terminal: 'LA', status: 'Available', cab_type: 'Day Cab', mpg: 5.9, curb_weight_lbs: 16800, gcwr_lbs: 80000 };
  const sleeper = { id: 2, unit_number: 'SL-1', current_terminal: 'SD', status: 'Available', cab_type: 'Sleeper', mpg: 6.3, curb_weight_lbs: 19500, gcwr_lbs: 80000 };

  // 3. LA -> SF (383.5 mi) is in the 300-420 mi hotel tier: DC-1 ($150 hotel, $0 deadhead) beats bobtailing SL-1 from SD (~$203),
  //    while SF -> SD (504.1 mi > 420 mi hard limit) MUST pick Sleeper SL-1!
  const longOrder = [{ id: 1, load_id: 'LD-LONG', origin_terminal: 'LA', destination_terminal: 'SF', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 8, required_trailer_type: 'Dry Van', due_in_hours: 24 }];
  const planLong = evaluateDispatchSequence({ orders: longOrder, tractorsInput: [dayCab, sleeper], trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  assert.equal(planLong.range_feasible, true);
  assert.equal(planLong.day_cab_hotel_cost_usd, 150);
  assert.ok(planLong.tractor_schedules.every((ts) => ts.tractor_unit_number === 'DC-1'));

  // 4a. Only Day Cab available on LA -> SF (383.5 mi) is allowed under two-tier V2.4.0 WITH $150 hotel fee
  const hotelPlan = evaluateDispatchSequence({ orders: longOrder, tractorsInput: [dayCab], trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  assert.equal(hotelPlan.day_cab_hotel_cost_usd, 150);
  // 4b. Only Day Cab available on SF -> SD (504.1 mi > 420 mi hard limit) MUST throw range limit error
  const veryLongOrder = [{ id: 3, load_id: 'LD-VLONG', origin_terminal: 'SF', destination_terminal: 'SD', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 8, required_trailer_type: 'Dry Van', due_in_hours: 24 }];
  assert.throws(() => {
    evaluateDispatchSequence({ orders: veryLongOrder, tractorsInput: [dayCab], trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  }, /Day Cab/i);

  // 5. LA -> SD (120.8 mi <= 300 mi) works cleanly with Day Cab
  const shortOrder = [{ id: 2, load_id: 'LD-SHORT', origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 20000, volume_cuft: 1000, pallet_count: 8, required_trailer_type: 'Dry Van', due_in_hours: 8 }];
  const planShort = evaluateDispatchSequence({ orders: shortOrder, tractorsInput: [dayCab], trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  assert.equal(planShort.range_feasible, true);
  assert.equal(planShort.tractor_schedules[0].tractor_unit_number, 'DC-1');

  console.log('[PASS] testV210SleeperCatalogAndDayCabRangeLimit');
}

testV201ParallelTimeAwareUsesIdleTractor();
testV210SleeperCatalogAndDayCabRangeLimit();

function testV220DockPreloadPenaltyAndRejects() {
  // 1. Default settings & Day Cab 6.8 MPG
  assert.equal(defaultSettings.late_penalty_usd_per_order, 300);
  assert.equal(defaultSettings.base_dock_minutes, 15);
  assert.equal(defaultSettings.minutes_per_pallet, 2);
  assert.equal(defaultSettings.drop_hook_minutes, 15);
  const dcModel = catalog.find((m) => m.model_code === 'TRAC-FL-CAS-2018-DC');
  assert.equal(dcModel.specs.mpg, 6.8);

  // 2. Schema v3 -> v4 migration syncs existing Day Cab MPG to 6.8 & enables dock/penalty defaults
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  const mig = repo.migrateIfNeeded({
    schema_version: 3,
    migrations: [{ version: 3, name: '003_time_scheduling_fields', applied_at: '2026-12-23T00:00:00Z' }],
    settings: { hq_terminal_code: 'LA', diesel_price_usd_per_gal: 6.5, driver_cpm_usd: 0.65, default_rate_per_lb_mile: 0.0001, avg_speed_mph: 45, day_cab_max_miles: 300, drop_hook_minutes: 0 },
    equipment_units: [{ id: 1, category: 'tractor', model_code: 'TRAC-FL-CAS-2018-DC', mpg: 5.9, status: 'Available' }],
    freight_orders: []
  });
  assert.equal(mig.schema_version, 22);
  assert.equal(mig.equipment_units[0].mpg, 6.8);
  assert.equal(mig.settings.late_penalty_usd_per_order, 300);
  assert.equal(mig.settings.base_dock_minutes, 15);
  assert.equal(mig.settings.minutes_per_pallet, 2);
  assert.equal(mig.settings.drop_hook_minutes, 15);

  // 3. Dock formula: 0 plt = 0m, 3 plt = 21m, 26 plt = 67m
  assert.equal(calcDockMinutes(0, 15, 2), 0);
  assert.equal(calcDockMinutes(3, 15, 2), 21);
  assert.equal(calcDockMinutes(26, 15, 2), 67);

  // 4. Pre-load + Drop & Hook: trailer ready at t=0, tractor arrives at t=120.
  //    5 pallets -> 25m load (finishes at t=25 <= 120), so tractor pays only drop_hook_minutes=15m -> departs at 135!
  const preloadPlan = {
    total_estimated_profit_usd: 500,
    trips: [
      {
        sequence_no: 1,
        leg_type: 'Loaded',
        tractor_unit_id: 1,
        tractor_unit_number: 'T01',
        trailer_unit_id: 10,
        trailer_unit_number: 'D001',
        origin_terminal: 'LA',
        destination_terminal: 'SD',
        empty_miles: 0,
        loaded_miles: 120.8,
        order_ids: ['LD-PRE'],
        pickup_ids: ['LD-PRE'],
        economics: { revenue_usd: 600, driver_cost_usd: 50, fuel_cost_usd: 50, estimated_profit_usd: 500 }
      }
    ]
  };
  const preOrders = [{ id: 1, load_id: 'LD-PRE', origin_terminal: 'LA', destination_terminal: 'SD', pallet_count: 5, due_in_hours: 4 }];
  const preTractors = [{ id: 1, unit_number: 'T01', available_at_min: 120 }];
  annotatePlanWithTiming(preloadPlan, preOrders, preTractors, { ...defaultSettings, pre_trip_minutes: 0 });
  const leg0 = preloadPlan.trips[0];
  assert.equal(leg0.preloaded, true);
  assert.equal(leg0.drop_hook_min, 15);
  assert.equal(leg0.start_min, 135);
  // Drive 120.8 mi @ 45 mph = 161 min -> arrive 296 -> unload 25 min -> end 321 (late vs 240 deadline by 81 min!)
  assert.equal(leg0.arrive_min, 296);
  assert.equal(leg0.unload_min, 25);
  assert.equal(leg0.end_min, 321);
  assert.equal(preloadPlan.late_order_count, 1);
  assert.equal(preloadPlan.total_late_min, 81);
  assert.equal(preloadPlan.late_penalty_usd, 300);
  assert.equal(preloadPlan.base_profit_usd, 500);
  assert.equal(preloadPlan.total_estimated_profit_usd, 200);

  // 5. Physically infeasible rejection check
  const dist = (a, b) => new RoutingService(matrix).getDistance(a, b);
  const rejects = findPhysicallyInfeasibleOrders(
    [{ id: 9, load_id: 'LD-IMP', origin_terminal: 'LA', destination_terminal: 'SD', pallet_count: 10, due_in_hours: 3 }],
    dist,
    defaultSettings
  );
  // 10 plt -> 35m load + 161m drive + 35m unload = 231m > 180m deadline
  assert.equal(rejects.length, 1);
  assert.equal(rejects[0].load_id, 'LD-IMP');
  assert.equal(rejects[0].min_physical_min, 231);
  assert.equal(rejects[0].shortfall_min, 51);

  console.log('[PASS] testV220DockPreloadPenaltyAndRejects');
}

testV220DockPreloadPenaltyAndRejects();


function testV230StopLogAndManualReposition() {
  // 1. Stop & wait log stitches origin load, intermediate stop (unload + idle + next load), and destination unload
  const stops = buildTractorTerminalStops({
    tractor_unit_number: 'T01',
    legs: [
      {
        origin_terminal: 'LA', destination_terminal: 'SD',
        start_min: 25, arrive_min: 186, end_min: 211,
        origin_wait_min: 25, load_min: 25, unload_min: 25, preloaded: false, drop_hook_min: 0
      },
      {
        origin_terminal: 'SD', destination_terminal: 'FRS',
        start_min: 300, arrive_min: 753, end_min: 788,
        origin_wait_min: 89, load_min: 25, unload_min: 35, preloaded: false, drop_hook_min: 0
      }
    ]
  });
  assert.equal(stops.length, 3);
  assert.equal(stops[0].terminal, 'LA');
  assert.equal(stops[0].wait_min, 25);
  assert.equal(stops[1].terminal, 'SD');
  assert.equal(stops[1].start_min, 186);
  assert.equal(stops[1].end_min, 300);
  assert.equal(stops[1].wait_min, 114);
  assert.ok(stops[1].breakdown.includes('Unload 25m'));
  assert.ok(stops[1].breakdown.includes('Load 25m'));
  assert.equal(stops[2].terminal, 'FRS');
  assert.equal(stops[2].wait_min, 35);

  // 2. Manual reposition: chained Bobtail (LA -> SD) then Empty (T01 + D001 SD -> LA)
  const dist = (a, b) => new RoutingService(matrix).getDistance(a, b);
  const tractors = [
    { id: 1, unit_number: 'DC-1', current_terminal: 'LA', status: 'Available', cab_type: 'Day Cab', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 10, unit_number: 'D001', current_terminal: 'SD', status: 'Available', trailer_type: 'Dry Van' }
  ];
  const plan = evaluateManualRepositionPlan({
    legs: [
      { tractor_unit_id: 1, trailer_unit_id: '', destination_terminal: 'SD' },
      { tractor_unit_id: 1, trailer_unit_id: 10, destination_terminal: 'LA' }
    ],
    tractorsInput: tractors,
    trailersInput: trailers,
    distanceLookup: dist,
    settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  assert.equal(plan.is_manual_reposition, true);
  assert.equal(plan.trips.length, 2);
  assert.equal(plan.trips[0].leg_type, 'Bobtail');
  assert.equal(plan.trips[1].leg_type, 'Empty');
  assert.equal(plan.total_miles, 241.6);
  assert.ok(plan.total_cost_usd > 0);
  assert.equal(plan.total_estimated_profit_usd, -plan.total_cost_usd);

  // 3. Rejects pulling a trailer not at the tractor's terminal
  assert.throws(() => {
    evaluateManualRepositionPlan({
      legs: [{ tractor_unit_id: 1, trailer_unit_id: 10, destination_terminal: 'FRS' }],
      tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
    });
  }, /not at/i);

  // 4a. Day Cab manual move LA -> SF (383.5 mi) succeeds with $150 hotel fee
  const repoHotel = evaluateManualRepositionPlan({
    legs: [{ tractor_unit_id: 1, trailer_unit_id: '', destination_terminal: 'SF' }],
    tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  assert.equal(repoHotel.day_cab_hotel_cost_usd, 150);
  // 4b. Rejects Day Cab > 420 mi hard limit (SD -> SAC = 505 mi)
  const sdTrk = [{ ...tractors[0], current_terminal: 'SD' }];
  assert.throws(() => {
    evaluateManualRepositionPlan({
      legs: [{ tractor_unit_id: 1, trailer_unit_id: '', destination_terminal: 'SAC' }],
      tractorsInput: sdTrk, trailersInput: trailers, distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
    });
  }, /Day Cab/i);

  console.log('[PASS] testV230StopLogAndManualReposition');
}

testV230StopLogAndManualReposition();


function testV240TerminalsKenworthAndHotelTier() {
  // 1. 7 terminals (added LB & OAK) and 21 verified highway routes
  assert.equal(terminals.length, 8);
  assert.ok(terminals.some((t) => t.code === 'LB'));
  assert.ok(terminals.some((t) => t.code === 'OAK'));
  assert.equal(matrix.routes.length, 28);
  const routing = new RoutingService(matrix);
  assert.equal(routing.getDistance('LB', 'LA').distance_miles, 22.0);
  assert.equal(routing.getDistance('OAK', 'SF').distance_miles, 12.0);
  assert.equal(routing.getDistance('LB', 'OAK').distance_miles, 394.0);
  assert.equal(routing.getDistance('OAK', 'SD').distance_miles, 493.0);

  // 2. Two new 2017 Kenworth T680 models loaded from data/vehicles/
  const kwDc = catalog.find((m) => m.model_code === 'TRAC-KW-T680-2017-DC');
  const kwSl = catalog.find((m) => m.model_code === 'TRAC-KW-T680-2017-SL');
  assert.ok(kwDc && kwSl);
  assert.equal(kwDc.cab_type, 'Day Cab');
  assert.equal(kwDc.specs.mpg, 6.9);
  assert.equal(kwDc.specs.msrp_usd, 142000);
  assert.equal(kwSl.cab_type, 'Sleeper');
  assert.equal(kwSl.specs.mpg, 6.4);
  assert.equal(kwSl.specs.msrp_usd, 155000);

  // 3. Hotel fee helper
  const dc = { cab_type: 'Day Cab' };
  const sl = { cab_type: 'Sleeper' };
  assert.equal(calcDayCabHotelFee(dc, 220.2, 300, 420, 150), 0);
  assert.equal(calcDayCabHotelFee(dc, 383.5, 300, 420, 150), 150);
  assert.equal(calcDayCabHotelFee(sl, 383.5, 300, 420, 150), 0);
  assert.equal(calcDayCabHotelFee(dc, 493.0, 300, 420, 150), 0);

  console.log('[PASS] testV240TerminalsKenworthAndHotelTier');
}

testV240TerminalsKenworthAndHotelTier();


function testV250ReturnHomeBobtailAndLateCountPriority() {
  // 1. Default settings updated for V2.5.0
  assert.equal(defaultSettings.day_cab_hard_max_miles, 450);
  assert.equal(defaultSettings.day_cab_return_home_threshold_miles, 150);

  // 2. 4-tier V3.0.0 compareDispatchPlans: profit DESC beats late_order_count & total_late_min
  const lowerProfitFewerLate = {
    late_order_count: 1,
    total_late_min: 90,
    total_estimated_profit_usd: 100,
    day_cab_return_bobtail_miles: 120
  };
  const higherProfitMoreLate = {
    late_order_count: 2,
    total_late_min: 10,
    total_estimated_profit_usd: 5000,
    day_cab_return_bobtail_miles: 0
  };
  assert.ok(compareDispatchPlans(higherProfitMoreLate, lowerProfitFewerLate) < 0);
  assert.ok(compareDispatchPlans(lowerProfitFewerLate, higherProfitMoreLate) > 0);

  // Tie-breaker #2 & #3: equal profit -> fewer late orders -> fewer late minutes
  const eqProf1 = { late_order_count: 1, total_late_min: 90, total_estimated_profit_usd: 500, day_cab_return_bobtail_miles: 0 };
  const eqProf2 = { late_order_count: 2, total_late_min: 10, total_estimated_profit_usd: 500, day_cab_return_bobtail_miles: 0 };
  assert.ok(compareDispatchPlans(eqProf1, eqProf2) < 0);
  const eqLate1 = { late_order_count: 1, total_late_min: 30, total_estimated_profit_usd: 500, day_cab_return_bobtail_miles: 0 };
  assert.ok(compareDispatchPlans(eqLate1, eqProf1) < 0);

  // Tie-breaker #4: fewest day_cab_return_bobtail_miles
  const a = { late_order_count: 0, total_late_min: 0, total_estimated_profit_usd: 1000, day_cab_return_bobtail_miles: 0 };
  const b = { late_order_count: 0, total_late_min: 0, total_estimated_profit_usd: 1000, day_cab_return_bobtail_miles: 120.8 };
  assert.ok(compareDispatchPlans(a, b) < 0);

  // 3. Schema v6 migration upgrades legacy 420 -> 450 and backfills threshold 150
  globalThis.localStorage._map.clear();
  const seedRepo = new StoreRepository({ terminals, catalog, defaultSettings });
  seedRepo.load();
  seedRepo.state.schema_version = 5;
  seedRepo.state.settings.day_cab_hard_max_miles = 420;
  delete seedRepo.state.settings.day_cab_return_home_threshold_miles;
  seedRepo.save();

  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.settings.day_cab_hard_max_miles, 450);
  assert.equal(repo.state.settings.day_cab_return_home_threshold_miles, 150);

  // 4. Return-home Bobtail vs Hotel logic in evaluateDispatchSequence
  const routing = new RoutingService(matrix);
  const dist = (x, y) => routing.getDistance(x, y);
  const baseRepo = new StoreRepository({ terminals, catalog, defaultSettings });
  baseRepo.load();
  const slSpec = catalog.find((m) => m.model_code === 'TRAC-FL-CAS-2016-SL');
  const dcTrk = baseRepo.state.equipment_units.filter((u) => u.category === 'tractor').map((u) => ({ ...u, current_terminal: 'LA' }));
  const slTrk = [{ ...dcTrk[0], unit_id: 99, model_code: slSpec.model_code, model_name: slSpec.model_name, cab_type: 'Sleeper', specs: { ...slSpec.specs }, current_terminal: 'LA' }];
  const trl = baseRepo.state.equipment_units.filter((u) => u.category === 'trailer').map((u) => ({ ...u, current_terminal: 'LA' }));

  const mkOrder = (id, orig, dest, wt, pal, rev) => ({
    load_id: id, commodity: 'General Freight', required_trailer_type: 'Dry Van',
    origin_terminal: orig, destination_terminal: dest, weight_lbs: wt,
    volume_cuft: pal * 120, pallet_count: pal,
    road_distance_miles: routing.getDistance(orig, dest).distance_miles,
    rate_per_lb_mile: 0.00010, revenue_usd: rev
  });

  // 4a. LA -> SD (120.8 mi <= 150 threshold, total 241.6 <= 450): auto-append paid Bobtail return, $0 hotel
  const sdRes = evaluateDispatchSequence({
    orders: [mkOrder('O-SD', 'LA', 'SD', 30000, 10, 2000)],
    tractorsInput: dcTrk, trailersInput: trl, distanceLookup: dist, settings: defaultSettings
  });
  assert.equal(sdRes.range_feasible, true);
  assert.equal(sdRes.day_cab_hotel_cost_usd, 0);
  assert.ok(Math.abs(sdRes.day_cab_return_bobtail_miles - 120.8) < 0.05);

  // 4b. LA -> SF (383.5 mi > 150 threshold, within 450): stay overnight $150 hotel, 0 return bobtail
  const sfRes = evaluateDispatchSequence({
    orders: [mkOrder('O-SF', 'LA', 'SF', 30000, 10, 3000)],
    tractorsInput: dcTrk, trailersInput: trl, distanceLookup: dist, settings: defaultSettings
  });
  assert.equal(sfRes.range_feasible, true);
  assert.equal(sfRes.day_cab_hotel_cost_usd, 150);
  assert.equal(sfRes.day_cab_return_bobtail_miles, 0);

  // 4c. LA -> SD -> LA closed loop (241.6 mi): $0 hotel, 0 return bobtail
  const loopRes = evaluateDispatchSequence({
    orders: [
      mkOrder('O-1', 'LA', 'SD', 20000, 6, 1500),
      mkOrder('O-2', 'SD', 'LA', 20000, 6, 1500)
    ],
    tractorsInput: dcTrk, trailersInput: trl, distanceLookup: dist, settings: defaultSettings
  });
  assert.equal(loopRes.range_feasible, true);
  assert.equal(loopRes.day_cab_hotel_cost_usd, 0);
  assert.equal(loopRes.day_cab_return_bobtail_miles, 0);

  // 4d. Sleeper never incurs hotel or return bobtail
  const slRes = evaluateDispatchSequence({
    orders: [mkOrder('O-SF-SL', 'LA', 'SF', 30000, 10, 3000)],
    tractorsInput: slTrk, trailersInput: trl, distanceLookup: dist, settings: defaultSettings
  });
  assert.equal(slRes.range_feasible, true);
  assert.equal(slRes.day_cab_hotel_cost_usd, 0);
  assert.equal(slRes.day_cab_return_bobtail_miles, 0);

  console.log('[PASS] testV250ReturnHomeBobtailAndLateCountPriority');
}

testV250ReturnHomeBobtailAndLateCountPriority();


function testV260ManualRecoveryCapNo300AndLoadStart() {
  // 1. Legacy 300 mi limit removed; new recovery defaults set
  assert.equal(defaultSettings.day_cab_max_miles, undefined);
  assert.equal(defaultSettings.day_cab_short_recovery_miles, 100);
  assert.equal(defaultSettings.day_cab_short_recovery_rate_usd_per_mile, 2);

  // 2. Helper: capped short recovery vs hotel fee vs sleeper/closed loop
  const dc = { cab_type: 'Day Cab' };
  const sl = { cab_type: 'Sleeper' };
  assert.deepEqual(calcManualRepositionRecoveryCost(sl, 81.1, 100, 2, 150), { cost_usd: 0, type: 'none' });
  assert.deepEqual(calcManualRepositionRecoveryCost(dc, 0, 100, 2, 150), { cost_usd: 0, type: 'none' });
  assert.deepEqual(calcManualRepositionRecoveryCost(dc, 12.0, 100, 2, 150), { cost_usd: 24, type: 'recovery' });
  assert.deepEqual(calcManualRepositionRecoveryCost(dc, 22.0, 100, 2, 150), { cost_usd: 44, type: 'recovery' });
  // OAK <-> SAC = 81.1 mi: 81.1 * 2 = $162.20, capped at $150 hotel fee
  assert.deepEqual(calcManualRepositionRecoveryCost(dc, 81.1, 100, 2, 150), { cost_usd: 150, type: 'recovery' });
  // LA <-> SD = 120.8 mi > 100 mi threshold: flat $150 hotel
  assert.deepEqual(calcManualRepositionRecoveryCost(dc, 120.8, 100, 2, 150), { cost_usd: 150, type: 'hotel' });

  // 3. Schema v7 migration removes legacy day_cab_max_miles and backfills recovery settings
  globalThis.localStorage._map.clear();
  const seed = new StoreRepository({ terminals, catalog, defaultSettings });
  seed.load();
  seed.state.schema_version = 6;
  seed.state.settings.day_cab_max_miles = 300;
  delete seed.state.settings.day_cab_short_recovery_miles;
  delete seed.state.settings.day_cab_short_recovery_rate_usd_per_mile;
  seed.save();

  const migrated7 = new StoreRepository({ terminals, catalog, defaultSettings });
  migrated7.load();
  assert.equal(migrated7.state.schema_version, 22);
  assert.equal(migrated7.state.settings.day_cab_max_miles, undefined);
  assert.equal(migrated7.state.settings.day_cab_short_recovery_miles, 100);
  assert.equal(migrated7.state.settings.day_cab_short_recovery_rate_usd_per_mile, 2);

  // 4. End-of-plan manual reposition recovery & closed-loop $0
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const dcTrk = [{ id: 1, unit_number: 'T-DC', cab_type: 'Day Cab', mpg: 6.8, current_terminal: 'LA' }];
  const oakTrk = [{ id: 2, unit_number: 'T-OAK', cab_type: 'Day Cab', mpg: 6.8, current_terminal: 'OAK' }];

  // LA -> LB (22 mi): recovery $44, hotel $0
  const lbRepo = evaluateManualRepositionPlan({
    legs: [{ tractor_unit_id: 1, trailer_unit_id: '', destination_terminal: 'LB' }],
    tractorsInput: dcTrk, trailersInput: [], distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  assert.equal(lbRepo.day_cab_recovery_cost_usd, 44);
  assert.equal(lbRepo.day_cab_hotel_cost_usd, 0);

  // OAK -> SAC (81.1 mi): recovery capped at $150
  const sacRepo = evaluateManualRepositionPlan({
    legs: [{ tractor_unit_id: 2, trailer_unit_id: '', destination_terminal: 'SAC' }],
    tractorsInput: oakTrk, trailersInput: [], distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  assert.equal(sacRepo.day_cab_recovery_cost_usd, 150);
  assert.equal(sacRepo.day_cab_hotel_cost_usd, 0);

  // LA -> LB -> LA closed loop: $0 recovery, $0 hotel
  const loopRepo = evaluateManualRepositionPlan({
    legs: [
      { tractor_unit_id: 1, trailer_unit_id: '', destination_terminal: 'LB' },
      { tractor_unit_id: 1, trailer_unit_id: '', destination_terminal: 'LA' }
    ],
    tractorsInput: dcTrk, trailersInput: [], distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  assert.equal(loopRepo.day_cab_recovery_cost_usd, 0);
  assert.equal(loopRepo.day_cab_hotel_cost_usd, 0);

  // 5. Order-centric load_start_min starts at trailer availability when pre-loaded
  const plan = {
    trips: [{
      sequence_no: 1, leg_type: 'Loaded',
      tractor_unit_id: 1, tractor_unit_number: 'T-DC',
      trailer_unit_id: 10, trailer_unit_number: 'TRL-1',
      origin_terminal: 'LA', destination_terminal: 'SD',
      loaded_miles: 120.8, empty_miles: 0,
      order_ids: ['LD-PRE'], pickup_ids: ['LD-PRE'],
      economics: { revenue_usd: 500, driver_cost_usd: 80, fuel_cost_usd: 110, estimated_profit_usd: 310 }
    }],
    total_estimated_profit_usd: 310
  };
  const preOrd = [{ id: 1, load_id: 'LD-PRE', origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 10000, pallet_count: 10, due_in_hours: 24 }];
  annotatePlanWithTiming(plan, preOrd, [{ id: 1, available_at_min: 60 }], { ...defaultSettings, pre_trip_minutes: 0 });
  const leg0 = plan.order_schedules[0].legs[0];
  assert.equal(leg0.preloaded, true);
  assert.equal(leg0.load_start_min, 0);
  assert.equal(leg0.start_min, 75); // tractor arrives at 60 + 15m drop & hook

  console.log('[PASS] testV260ManualRecoveryCapNo300AndLoadStart');
}

testV260ManualRecoveryCapNo300AndLoadStart();


function testV270BreakdownOrderAndMaintenanceModule() {
  // 1. Chronological Check-in/BOL breakdown (Check-in/BOL first, intermediate stop deduplicated)
  const stops = buildTractorTerminalStops({
    tractor_unit_number: 'T-01',
    legs: [
      {
        origin_terminal: 'LA', destination_terminal: 'FRS',
        trailer_wait_min: 30, origin_wait_min: 65,
        load_min: 35, load_dock_base_min: 15, load_pallet_min: 20,
        unload_min: 35, unload_dock_base_min: 15, unload_pallet_min: 20,
        drop_hook_min: 0, preloaded: false,
        start_min: 65, arrive_min: 359, end_min: 394
      },
      {
        origin_terminal: 'FRS', destination_terminal: 'SF',
        trailer_wait_min: 0, origin_wait_min: 0,
        load_min: 35, load_dock_base_min: 15, load_pallet_min: 20,
        unload_min: 25, unload_dock_base_min: 15, unload_pallet_min: 10,
        drop_hook_min: 0, preloaded: false,
        start_min: 414, arrive_min: 660, end_min: 685
      }
    ]
  });
  assert.equal(stops[0].breakdown, 'Wait 0h 30m + Check-in/BOL 15m + Load 20m');
  assert.equal(stops[1].breakdown, 'Check-in/BOL 15m + Unload 20m + Load 20m');
  assert.equal(stops[2].breakdown, 'Check-in/BOL 15m + Unload 10m');

  // 2. Maintenance module: Schema v8, add/run/remove, Archive lock, reserved fields
  globalThis.localStorage._map.clear();
  const seed = new StoreRepository({ terminals, catalog, defaultSettings });
  seed.load();
  seed.state.schema_version = 7;
  delete seed.state.maintenance_records;
  seed.save();

  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);
  assert.ok(Array.isArray(repo.state.maintenance_records));

  const unit = repo.state.equipment_units[0];
  repo.addUnitToMaintenance(unit.id);
  assert.equal(unit.status, 'Maintenance');

  // Cannot archive while in Maintenance
  assert.throws(() => repo.archiveUnit(unit.id), /Maintenance/i);

  // V4.6.0: Timed PM service runs on simulation clock and settles via advanceToNextEvent
  const rec = repo.runUnitMaintenance(unit.id, 'pm');
  assert.equal(rec.status, 'In Progress');
  assert.equal(rec.duration_min, 180);
  assert.equal(rec.cost_usd, 450);
  const adv = repo.advanceToNextEvent();
  assert.equal(adv.settledMaintenances.length, 1);
  assert.equal(unit.status, 'Maintenance'); // stays in Maintenance until removed
  assert.ok(unit.last_service_at);
  assert.equal(repo.state.maintenance_records.length, 1);

  // Remove restores Available status
  repo.removeUnitFromMaintenance(unit.id);
  assert.equal(unit.status, 'Available');

  console.log('[PASS] testV270BreakdownOrderAndMaintenanceModule');
}

testV270BreakdownOrderAndMaintenanceModule();


function testV280WabashBrennerTankerRules() {
  // 1. Catalog loads 2022 Wabash Brenner 6500 gal Food Grade Tanker (no pallets key)
  const brenner = catalog.find((m) => m.model_code === 'TRL-WAB-BRN-2022-6500-FG');
  assert.ok(brenner);
  assert.equal(brenner.manufacturer, 'Wabash');
  assert.equal(brenner.year, 2022);
  assert.equal(brenner.trailer_type, 'Tanker');
  assert.equal(brenner.trailer_subtype, 'Food Grade');
  assert.equal(brenner.specs.volume_gal, 6500);
  assert.equal(brenner.specs.empty_weight_lbs, 14700);
  assert.equal(brenner.specs.gvwr_lbs, 65000);
  assert.equal(brenner.specs.max_payload_lbs, 50300);
  assert.equal(brenner.specs.msrp_usd, 90000);
  assert.equal(brenner.specs.max_pallets_48x40, undefined);

  // 2. Default liquid & rate settings
  assert.equal(defaultSettings.liquid_pump_rate_gpm, 100);
  assert.equal(defaultSettings.tanker_rate_per_lb_mile, 0.000155);

  // 3. Schema v9 migration backfills liquid settings & preserves subtype on acquire
  globalThis.localStorage._map.clear();
  const seed = new StoreRepository({ terminals, catalog, defaultSettings });
  seed.load();
  seed.state.schema_version = 8;
  delete seed.state.settings.liquid_pump_rate_gpm;
  delete seed.state.settings.tanker_rate_per_lb_mile;
  seed.save();

  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.settings.liquid_pump_rate_gpm, 100);
  assert.equal(repo.state.settings.tanker_rate_per_lb_mile, 0.000155);

  const unit = repo.acquireEquipment(brenner);
  assert.equal(unit.trailer_type, 'Tanker');
  assert.equal(unit.trailer_subtype, 'Food Grade');
  assert.equal(unit.max_volume_gal, 6500);

  // 4. Strict type/subtype isolation, gallon capacity, and no consolidation
  const dryVan = repo.state.equipment_units.find((u) => u.trailer_type === 'Dry Van');
  const tractor = repo.state.equipment_units.find((u) => u.category === 'tractor');
  const liquidOrder = {
    load_id: 'LD-LIQ-1', origin_terminal: 'LA', destination_terminal: 'SD',
    required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade',
    weight_lbs: 45000, volume_gal: 6000, volume_cuft: 0, pallet_count: 0, due_in_hours: 24
  };
  assert.equal(canLoadOrder(dryVan, liquidOrder, tractor).ok, false);
  assert.equal(canLoadOrder(unit, liquidOrder, tractor).ok, true);
  assert.equal(canLoadOrder(unit, { ...liquidOrder, volume_gal: 6600 }, tractor).ok, false);
  assert.equal(canLoadOrder(unit, { ...liquidOrder, required_trailer_subtype: 'Chemical' }, tractor).ok, false);
  assert.equal(canLoadOrder({ ...unit, used_orders_count: 1 }, liquidOrder, tractor).ok, false);

  // 5. Liquid pump timing: 6,000 gal @ 100 GPM = 60m + 15m Check-in/BOL = 75m; NO Pre-load
  const plan = {
    trips: [{
      sequence_no: 1, leg_type: 'Loaded',
      tractor_unit_id: tractor.id, tractor_unit_number: tractor.unit_number,
      trailer_unit_id: unit.id, trailer_unit_number: unit.unit_number,
      origin_terminal: 'LA', destination_terminal: 'SD',
      loaded_miles: 120.8, empty_miles: 0,
      order_ids: ['LD-LIQ-1'], pickup_ids: ['LD-LIQ-1'],
      economics: { revenue_usd: 761.04, driver_cost_usd: 80, fuel_cost_usd: 115, estimated_profit_usd: 566.04 }
    }],
    total_estimated_profit_usd: 566.04
  };
  annotatePlanWithTiming(plan, [liquidOrder], [{ id: tractor.id, available_at_min: 60 }], { ...defaultSettings, pre_trip_minutes: 0 });
  const leg0 = plan.trips[0];
  assert.equal(leg0.preloaded, false); // Pre-load disabled for Tanker
  assert.equal(leg0.load_dock_base_min, 15);
  assert.equal(leg0.load_pallet_min, 60); // 6,000 gal / 100 GPM
  assert.equal(leg0.load_min, 75);
  assert.equal(leg0.start_min, 60 + 75); // tractor arrives at 60 + live load 75
  assert.equal(leg0.unload_min, 75);

  console.log('[PASS] testV280WabashBrennerTankerRules');
}

testV280WabashBrennerTankerRules();


function testV281TankerLoadStartAfterBolAndEmptyDropHook() {
  // 1. Tanker order load_start_min starts AFTER Check-in/BOL (15m) completes
  const liquidOrder = {
    load_id: 'LD-0069', origin_terminal: 'FRS', destination_terminal: 'SAC',
    required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade',
    weight_lbs: 20000, volume_gal: 5000, volume_cuft: 0, pallet_count: 0, due_in_hours: 9
  };
  const plan = {
    trips: [
      {
        sequence_no: 1, leg_type: 'Empty', is_empty_reposition: true,
        tractor_unit_id: 1, tractor_unit_number: 'T01',
        trailer_unit_id: 10, trailer_unit_number: 'TK01FG',
        origin_terminal: 'LA', destination_terminal: 'FRS',
        empty_miles: 220.2, loaded_miles: 0, order_ids: [], pickup_ids: [],
        economics: { revenue_usd: 0, driver_cost_usd: 143, fuel_cost_usd: 210, estimated_profit_usd: -353 }
      },
      {
        sequence_no: 2, leg_type: 'Loaded',
        tractor_unit_id: 1, tractor_unit_number: 'T01',
        trailer_unit_id: 10, trailer_unit_number: 'TK01FG',
        origin_terminal: 'FRS', destination_terminal: 'SAC',
        empty_miles: 0, loaded_miles: 169.6, order_ids: ['LD-0069'], pickup_ids: ['LD-0069'],
        economics: { revenue_usd: 474.88, driver_cost_usd: 110, fuel_cost_usd: 162, estimated_profit_usd: 202.88 }
      },
      // T03 Bobtail SD -> SAC, then hooks empty TK01FG at SAC -> must pay 15m Drop & Hook!
      {
        sequence_no: 3, leg_type: 'Bobtail', is_empty_reposition: true,
        tractor_unit_id: 3, tractor_unit_number: 'T03',
        trailer_unit_id: null, trailer_unit_number: null,
        origin_terminal: 'SD', destination_terminal: 'SAC',
        empty_miles: 505, loaded_miles: 0, order_ids: [], pickup_ids: [],
        economics: { revenue_usd: 0, driver_cost_usd: 328, fuel_cost_usd: 521, estimated_profit_usd: -849 }
      },
      {
        sequence_no: 4, leg_type: 'Empty', is_empty_reposition: true,
        tractor_unit_id: 3, tractor_unit_number: 'T03',
        trailer_unit_id: 10, trailer_unit_number: 'TK01FG',
        origin_terminal: 'SAC', destination_terminal: 'FRS',
        empty_miles: 169.6, loaded_miles: 0, order_ids: [], pickup_ids: [],
        economics: { revenue_usd: 0, driver_cost_usd: 110, fuel_cost_usd: 175, estimated_profit_usd: -285 }
      }
    ],
    total_estimated_profit_usd: -1284.12
  };
  annotatePlanWithTiming(plan, [liquidOrder], [{ id: 1, available_at_min: 0 }, { id: 3, available_at_min: 0 }], { ...defaultSettings, pre_trip_minutes: 0 });
  // T01 arrives FRS at 294m (4h 54m); Check-in/BOL is 15m; actual liquid loading begins at 309m (5h 09m)
  const ordLeg = plan.order_schedules[0].legs[0];
  assert.equal(ordLeg.load_start_min, 294 + 15);
  assert.equal(ordLeg.start_min, 294 + 15 + 50);

  // T03 arrives Bobtail at SAC at 673m (11h 13m), hooks empty TK01FG (+15m Drop & Hook = 688m)
  assert.equal(plan.trips[3].drop_hook_min, 15);
  assert.equal(plan.trips[3].start_min, 673 + 15);
  const t03Stops = buildTractorTerminalStops(plan.tractor_schedules.find((t) => t.tractor_unit_id === 3));
  assert.equal(t03Stops[1].wait_min, 15);
  assert.equal(t03Stops[1].breakdown, 'Drop & Hook 15m');

  assert.equal(plan.liquid_pump_rate_gpm_used, 100);
  console.log('[PASS] testV281TankerLoadStartAfterBolAndEmptyDropHook');
}

testV281TankerLoadStartAfterBolAndEmptyDropHook();


function testV300JointSearchAvoids505miRescue() {
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = [
    { id: 1, unit_number: 'T01', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 },
    { id: 2, unit_number: 'T02', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.9, curb_weight_lbs: 17100, gcwr_lbs: 80000 },
    { id: 3, unit_number: 'T03', category: 'tractor', cab_type: 'Sleeper', status: 'Available', current_terminal: 'SD', mpg: 6.4, curb_weight_lbs: 19800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 10, unit_number: 'D001', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 },
    { id: 11, unit_number: 'TK01FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 },
    { id: 12, unit_number: 'TK02FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 }
  ];
  const orders = [
    { id: 1, load_id: 'LD-0065', required_trailer_type: 'Dry Van', origin_terminal: 'LA', destination_terminal: 'LB', weight_lbs: 30000, volume_cuft: 2300, pallet_count: 14, due_in_hours: 6, revenue_usd: 66.00 },
    { id: 2, load_id: 'LD-0067', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'FRS', destination_terminal: 'LA', weight_lbs: 20000, volume_gal: 5000, volume_cuft: 0, pallet_count: 0, due_in_hours: 11, revenue_usd: 616.56 },
    { id: 3, load_id: 'LD-0069', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'FRS', destination_terminal: 'SAC', weight_lbs: 20000, volume_gal: 5000, volume_cuft: 0, pallet_count: 0, due_in_hours: 9, revenue_usd: 474.88 }
  ];
  const res = evaluateDispatchSequence({ orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  const maxBobtailLeg = Math.max(0, ...res.trips.filter((t) => t.leg_type === 'Bobtail').map((t) => t.empty_miles || 0));
  console.log(`  [V3.0.0 Alvin Scenario] status=${res.solver_status}, iter=${res.iterations}, late=${res.late_order_count} (${res.total_late_min}m), profit=$${res.total_estimated_profit_usd}, maxBobtail=${maxBobtailLeg} mi`);
  assert.ok(res.iterations > 10, 'Expected joint search to evaluate many candidates');
  // V3.0.0 economic-first ranking (profit DESC) avoids the expensive 505 mi SD->SAC Bobtail rescue
  // and picks the T03-only tanker chain (~-$1008.29 vs -$1774.19).
  assert.ok(maxBobtailLeg < 500, `Expected no 505 mi rescue Bobtail, got ${maxBobtailLeg} mi`);
  assert.ok(res.total_estimated_profit_usd > -1100, `Expected profit > -$1100, got $${res.total_estimated_profit_usd}`);
  console.log('[PASS] testV300JointSearchAvoids505miRescue');
}

testV300JointSearchAvoids505miRescue();

function testV310LargeOrderLocalSearch() {
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = [
    { id: 1, unit_number: 'T01', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 },
    { id: 2, unit_number: 'T02', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.9, curb_weight_lbs: 17100, gcwr_lbs: 80000 },
    { id: 3, unit_number: 'T03', category: 'tractor', cab_type: 'Sleeper', status: 'Available', current_terminal: 'SD', mpg: 6.4, curb_weight_lbs: 19800, gcwr_lbs: 80000 },
    { id: 4, unit_number: 'T04', category: 'tractor', cab_type: 'Sleeper', status: 'Available', current_terminal: 'SF', mpg: 6.3, curb_weight_lbs: 19600, gcwr_lbs: 80000 },
    { id: 5, unit_number: 'T05', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'SAC', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 10, unit_number: 'D001', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 },
    { id: 11, unit_number: 'D002', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'SF', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 },
    { id: 12, unit_number: 'D003', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'SAC', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 },
    { id: 13, unit_number: 'TK01FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 },
    { id: 14, unit_number: 'TK02FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'FRS', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 },
    { id: 15, unit_number: 'TK03FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 }
  ];
  const orders = [
    { id: 1, load_id: 'LD-101', required_trailer_type: 'Dry Van', origin_terminal: 'LA', destination_terminal: 'LB', weight_lbs: 18000, volume_cuft: 1200, pallet_count: 10, due_in_hours: 8 },
    { id: 2, load_id: 'LD-102', required_trailer_type: 'Dry Van', origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 16000, volume_cuft: 1100, pallet_count: 8, due_in_hours: 12 },
    { id: 3, load_id: 'LD-103', required_trailer_type: 'Dry Van', origin_terminal: 'LA', destination_terminal: 'FRS', weight_lbs: 22000, volume_cuft: 1600, pallet_count: 12, due_in_hours: 18 },
    { id: 4, load_id: 'LD-104', required_trailer_type: 'Dry Van', origin_terminal: 'SF', destination_terminal: 'OAK', weight_lbs: 15000, volume_cuft: 1000, pallet_count: 8, due_in_hours: 6 },
    { id: 5, load_id: 'LD-105', required_trailer_type: 'Dry Van', origin_terminal: 'SF', destination_terminal: 'SAC', weight_lbs: 19000, volume_cuft: 1400, pallet_count: 10, due_in_hours: 14 },
    { id: 6, load_id: 'LD-106', required_trailer_type: 'Dry Van', origin_terminal: 'SAC', destination_terminal: 'FRS', weight_lbs: 21000, volume_cuft: 1500, pallet_count: 11, due_in_hours: 20 },
    { id: 7, load_id: 'LD-107', required_trailer_type: 'Dry Van', origin_terminal: 'SD', destination_terminal: 'LA', weight_lbs: 20000, volume_cuft: 1300, pallet_count: 10, due_in_hours: 16 },
    { id: 8, load_id: 'LD-108', required_trailer_type: 'Dry Van', origin_terminal: 'OAK', destination_terminal: 'SAC', weight_lbs: 14000, volume_cuft: 900, pallet_count: 6, due_in_hours: 15 },
    { id: 9, load_id: 'LD-109', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'FRS', destination_terminal: 'LA', weight_lbs: 38000, volume_gal: 5200, volume_cuft: 0, pallet_count: 0, due_in_hours: 20 },
    { id: 10, load_id: 'LD-110', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'FRS', destination_terminal: 'SAC', weight_lbs: 35000, volume_gal: 4800, volume_cuft: 0, pallet_count: 0, due_in_hours: 24 },
    { id: 11, load_id: 'LD-111', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 32000, volume_gal: 4500, volume_cuft: 0, pallet_count: 0, due_in_hours: 18 },
    { id: 12, load_id: 'LD-112', required_trailer_type: 'Dry Van', origin_terminal: 'LB', destination_terminal: 'SD', weight_lbs: 17000, volume_cuft: 1100, pallet_count: 9, due_in_hours: 22 }
  ];

  // Baseline (timeBudgetMs = 0 disables SA loop)
  const baseline = evaluateDispatchSequence({ orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: defaultSettings, timeBudgetMs: 0 });
  // V3.1.0 SA local search (900ms budget for fast test run)
  const sa = evaluateDispatchSequence({ orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: defaultSettings, timeBudgetMs: 900 });

  console.log(`  [V3.1.0 12-order] baseline: iter=${baseline.iterations}, profit=$${baseline.total_estimated_profit_usd} | SA: mode=${sa.search_mode}, iter=${sa.iterations}, elapsed=${sa.elapsed_ms}ms, profit=$${sa.total_estimated_profit_usd}, late=${sa.late_order_count}`);
  assert.equal(sa.search_mode, 'local-search-sa');
  assert.equal(sa.range_feasible, true);
  assert.equal(sa.order_schedules.length, 12);
  assert.ok(sa.elapsed_ms < 2000, `Expected < 2000ms, got ${sa.elapsed_ms}ms`);
  assert.ok(sa.iterations > baseline.iterations + 10, `Expected SA to evaluate many more candidates (${sa.iterations} vs ${baseline.iterations})`);
  assert.ok(compareDispatchPlans(sa, baseline) <= 0, 'SA must never be worse than baseline!');

  // Verify strict Tanker isolation: no Tanker order shares a Loaded trip leg with another order
  const tankerLoadIds = new Set(['LD-109', 'LD-110', 'LD-111']);
  for (const trip of sa.trips) {
    if (trip.leg_type !== 'Loaded') continue;
    const ids = (trip.order_ids || []).map((id) => orders.find((o) => o.id === id)?.load_id);
    if (ids.some((lid) => tankerLoadIds.has(lid))) {
      assert.equal(ids.length, 1, `Tanker leg must never consolidate: ${ids.join(',')}`);
    }
  }
  console.log('[PASS] testV310LargeOrderLocalSearch');
}

testV310LargeOrderLocalSearch();

function testV311MultiOptionPlans() {
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = [
    { id: 1, unit_number: 'T01', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 },
    { id: 2, unit_number: 'T02', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.9, curb_weight_lbs: 17100, gcwr_lbs: 80000 },
    { id: 3, unit_number: 'T03', category: 'tractor', cab_type: 'Sleeper', status: 'Available', current_terminal: 'SD', mpg: 6.4, curb_weight_lbs: 19800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 10, unit_number: 'D001', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 },
    { id: 11, unit_number: 'TK01FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 },
    { id: 12, unit_number: 'TK02FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 }
  ];
  const orders = [
    { id: 1, load_id: 'LD-0065', required_trailer_type: 'Dry Van', origin_terminal: 'LA', destination_terminal: 'LB', weight_lbs: 30000, volume_cuft: 2300, pallet_count: 14, due_in_hours: 6, revenue_usd: 66.00 },
    { id: 2, load_id: 'LD-0067', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'FRS', destination_terminal: 'LA', weight_lbs: 20000, volume_gal: 5000, volume_cuft: 0, pallet_count: 0, due_in_hours: 11, revenue_usd: 616.56 },
    { id: 3, load_id: 'LD-0069', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'FRS', destination_terminal: 'SAC', weight_lbs: 20000, volume_gal: 5000, volume_cuft: 0, pallet_count: 0, due_in_hours: 9, revenue_usd: 474.88 }
  ];
  const res = evaluateDispatchSequence({ orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  const opts = res.alternative_plans || [];
  console.log('  [V3.1.1 Options]', opts.map((o) => `${o.option_label}: profit=$${o.total_estimated_profit_usd}, late=${o.late_order_count}(${o.total_late_min}m), empty=${o.empty_miles_total}mi`).join(' | '));
  assert.ok(opts.length >= 1, 'Expected at least 1 plan option');
  assert.equal(opts[0].option_key, 'max_profit');
  if (opts.some((o) => o.option_key === 'min_lateness')) {
    const maxProf = opts.find((o) => o.option_key === 'max_profit');
    const minLate = opts.find((o) => o.option_key === 'min_lateness');
    assert.ok(maxProf.total_estimated_profit_usd >= minLate.total_estimated_profit_usd);
    assert.ok(minLate.total_late_min <= maxProf.total_late_min);
  }
  console.log('[PASS] testV311MultiOptionPlans');
}

testV311MultiOptionPlans();

function testV312DryVanDedicatedToggle() {
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = [
    { id: 1, unit_number: 'T01', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 10, unit_number: 'D001', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 13600, max_payload_lbs: 54400, max_volume_cuft: 4050, max_pallets: 26 }
  ];
  const orders = [
    { id: 1, load_id: 'LD-DED-1', required_trailer_type: 'Dry Van', dedicated_only: true, origin_terminal: 'LA', destination_terminal: 'LB', weight_lbs: 10000, volume_cuft: 800, pallet_count: 6, due_in_hours: 12 },
    { id: 2, load_id: 'LD-LTL-2', required_trailer_type: 'Dry Van', dedicated_only: false, origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 10000, volume_cuft: 800, pallet_count: 6, due_in_hours: 12 }
  ];
  const res = evaluateDispatchSequence({ orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup: dist, settings: defaultSettings });
  // Because LD-DED-1 has dedicated_only=true, it must NEVER share a Loaded leg with LD-LTL-2
  for (const tr of res.trips) {
    if (tr.leg_type !== 'Loaded') continue;
    if ((tr.order_ids || []).includes(1)) {
      assert.equal(tr.order_ids.length, 1, 'Dedicated Dry Van order must never consolidate with another order');
    }
  }
  console.log('[PASS] testV312DryVanDedicatedToggle');
}

testV312DryVanDedicatedToggle();

function testV320WashModuleAndTankerOncePerDispatch() {
  // 1. Certified Tank Washout terminals: LA, LB, FRS, OAK (true); SD, SF, SAC (false); Truck Wash = all 7
  const woCodes = terminals.filter((t) => t.has_tank_washout).map((t) => t.code).sort();
  assert.deepEqual(woCodes, ['FRS', 'LA', 'LB', 'OAK', 'STK']);
  assert.equal(terminals.every((t) => t.has_truck_wash === true), true);

  // 2. Single-use-per-dispatch: 1 Clean Tanker CANNOT fulfill 2 Tanker orders in one run
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = [
    { id: 1, unit_number: 'T01', category: 'tractor', cab_type: 'Day Cab', status: 'Available', current_terminal: 'LA', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 }
  ];
  const oneTanker = [
    { id: 10, unit_number: 'TK01FG', category: 'trailer', trailer_type: 'Tanker', trailer_subtype: 'Food Grade', tank_clean_status: 'Clean', status: 'Available', current_terminal: 'LA', empty_weight_lbs: 14700, max_payload_lbs: 50300, max_volume_gal: 6500, max_volume_cuft: 0, max_pallets: 0 }
  ];
  const twoOrders = [
    { id: 1, load_id: 'LD-T1', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 20000, volume_gal: 4000, volume_cuft: 0, pallet_count: 0, due_in_hours: 12 },
    { id: 2, load_id: 'LD-T2', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', origin_terminal: 'LA', destination_terminal: 'LB', weight_lbs: 20000, volume_gal: 4000, volume_cuft: 0, pallet_count: 0, due_in_hours: 12 }
  ];
  assert.throws(() => {
    evaluateDispatchSequence({ orders: twoOrders, tractorsInput: tractors, trailersInput: oneTanker, distanceLookup: dist, settings: defaultSettings });
  });

  // 3. After 1 Tanker dispatch at LA -> SD, Tanker becomes Dirty, blocked at SD Washout, movable via Repositioning to LA, washed -> Clean
  globalThis.localStorage._map.clear();
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const tankerModel = catalog.find((m) => m.trailer_type === 'Tanker');
  const tk = repo.acquireEquipment(tankerModel);
  assert.equal(tk.tank_clean_status, 'Clean');

  const trk = repo.state.equipment_units.find((u) => u.category === 'tractor' && u.status === 'Available');
  const singleOrder = repo.addOrder({
    load_id: 'LD-W1', commodity: 'orange juice', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade',
    origin_terminal: 'LA', destination_terminal: 'SD', weight_lbs: 20000, volume_gal: 4000, volume_cuft: 0, pallet_count: 0,
    due_in_hours: 12, road_distance_miles: 120.8, rate_per_lb_mile: 0.00014, revenue_usd: 338.24
  });
  const plan = evaluateDispatchSequence({
    orders: [singleOrder], tractorsInput: [trk], trailersInput: [tk], distanceLookup: dist, settings: defaultSettings
  });
  repo.recordCompletedDispatch(plan);
  const updatedTk = repo.state.equipment_units.find((u) => u.id === tk.id);
  assert.equal(updatedTk.current_terminal, 'SD');
  assert.equal(updatedTk.tank_clean_status, 'Dirty');

  // Cannot enter Tank Washout at SD (not certified)
  assert.throws(() => repo.addUnitToWash(updatedTk.id, 'tank_washout', terminals), /no certified Tank Washout/);

  // Dirty tanker is excluded from Freight Dispatch
  assert.match(canLoadOrder(updatedTk, { origin_terminal: 'SD', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', weight_lbs: 20000, volume_gal: 4000 }).reason, /Dirty/);

  // Move Dirty tanker back to LA (certified) via manual repositioning
  updatedTk.current_terminal = 'LA';
  repo.addUnitToWash(updatedTk.id, 'tank_washout', terminals);
  assert.equal(updatedTk.status, 'Washing');
  assert.throws(() => repo.archiveUnit(updatedTk.id), /Wash/);
  assert.throws(() => repo.addUnitToMaintenance(updatedTk.id), /Wash/);

  const rec = repo.runUnitWash(updatedTk.id);
  assert.equal(rec.duration_min, 120);
  assert.equal(rec.cost_usd, 250);
  assert.equal(rec.status, 'In Progress');
  assert.throws(() => repo.removeUnitFromWash(updatedTk.id), /currently washing/);
  const washRes = repo.advanceClock(120);
  assert.equal(washRes.settledWashes.length, 1);
  assert.equal(updatedTk.tank_clean_status, 'Clean');
  assert.equal(updatedTk.status, 'Washing'); // Stays locked in Wash until manual release
  assert.equal(updatedTk.active_wash, undefined);
  repo.removeUnitFromWash(updatedTk.id);
  assert.equal(updatedTk.status, 'Available');
  assert.equal(canLoadOrder(updatedTk, { origin_terminal: 'LA', required_trailer_type: 'Tanker', required_trailer_subtype: 'Food Grade', weight_lbs: 20000, volume_gal: 4000 }).ok, true);
  console.log('[PASS] testV320WashModuleAndTankerOncePerDispatch');
}

testV320WashModuleAndTankerOncePerDispatch();

function testV330PartsInventoryAndSideSkirts() {
  const partsIdx = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/parts/index.json'), 'utf8'));
  const partsCatalog = partsIdx.parts.map((f) => JSON.parse(fs.readFileSync(path.join(__dirname, '../data/parts', f), 'utf8')));
  assert.equal(partsCatalog.length, 3);

  const cx = partsCatalog.find((p) => p.part_code === 'PRT-WAB-CX-53');
  assert.equal(cx.specs.weight_lbs, 180);
  assert.equal(cx.specs.fuel_bonus_pct, 0.056);

  globalThis.localStorage._map.clear();
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);

  // Buy 1x Wabash AeroSkirt CX
  const row = repo.buyPart(cx, 1);
  assert.equal(row.quantity, 1);

  const dv = repo.state.equipment_units.find((u) => u.category === 'trailer' && u.trailer_type === 'Dry Van');
  const trk = repo.state.equipment_units.find((u) => u.category === 'tractor');
  const tankerModel = catalog.find((m) => m.trailer_type === 'Tanker');
  const tk = repo.acquireEquipment(tankerModel);

  const basePayload = effectiveMaxPayloadLbs(dv, trk);

  // Tanker & Tractor cannot install Side Skirts
  repo.addUnitToMaintenance(tk.id);
  assert.throws(() => repo.installSideSkirt(tk.id, cx.part_code), /Dry Van or Reefer/);
  repo.removeUnitFromMaintenance(tk.id);

  // Must be in Maintenance to install
  assert.throws(() => repo.installSideSkirt(dv.id, cx.part_code), /Maintenance/);

  repo.addUnitToMaintenance(dv.id);
  const { unit: skirtedDv, record } = repo.installSideSkirt(dv.id, cx.part_code);
  assert.equal(skirtedDv.has_side_skirt, true);
  assert.equal(skirtedDv.skirt_weight_lbs, 180);
  assert.equal(skirtedDv.skirt_fuel_bonus_pct, 0.056);
  assert.equal(record.duration_min, 0);
  assert.equal(record.cost_usd, 0);
  assert.equal(repo.state.parts_inventory.find((p) => p.part_code === cx.part_code).quantity, 0);

  // Double install blocked
  assert.throws(() => repo.installSideSkirt(dv.id, cx.part_code), /already has a Side Skirt/);

  // Payload drops by exactly 180 lbs
  assert.equal(effectiveMaxPayloadLbs(skirtedDv, trk), basePayload - 180);

  // Fuel cost strictly lower on Loaded/Empty leg, unchanged on Bobtail
  const baseLoaded = calculateTripCost({ weight_lbs: 20000, loaded_miles: 200, empty_miles: 0, rate_per_lb_mile: 0.0001, driver_cpm: 0.65, diesel_price: 6.5, tractor_mpg: 6.8 });
  const skirtLoaded = calculateTripCost({ weight_lbs: 20000, loaded_miles: 200, empty_miles: 0, rate_per_lb_mile: 0.0001, driver_cpm: 0.65, diesel_price: 6.5, tractor_mpg: 6.8, trailer_fuel_bonus_pct: 0.056 });
  assert.ok(skirtLoaded.fuel_cost_usd < baseLoaded.fuel_cost_usd);

  // Remove skirt restores inventory, clears badge, restores payload
  repo.removeSideSkirt(dv.id);
  assert.equal(dv.has_side_skirt, false);
  assert.equal(repo.state.parts_inventory.find((p) => p.part_code === cx.part_code).quantity, 1);
  assert.equal(effectiveMaxPayloadLbs(dv, trk), basePayload);
  console.log('[PASS] testV330PartsInventoryAndSideSkirts');
}

testV330PartsInventoryAndSideSkirts();


function testV340ReeferTrailersAndTruConfig() {
  const truIdx = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/reefer_units/index.json'), 'utf8'));
  const truUnits = truIdx.units.map((f) => JSON.parse(fs.readFileSync(path.join(__dirname, '../data/reefer_units', f), 'utf8')));
  assert.equal(truUnits.length, 2);

  const utilReefer = catalog.find((m) => m.model_code === 'TRL-UTIL-3000R-2022-53-RF');
  const wabashReefer = catalog.find((m) => m.model_code === 'TRL-WAB-ARCTIC-2022-53-RF');
  assert.ok(utilReefer && wabashReefer);
  assert.equal(utilReefer.specs.msrp_usd, 58000);
  assert.equal(wabashReefer.specs.msrp_usd, 60000);
  assert.equal(utilReefer.specs.carb_compliant, undefined);
  assert.equal(wabashReefer.specs.carb_compliant, undefined);

  const tkS600 = truUnits.find((t) => t.unit_code === 'TRU-TK-S600');
  const carrier7500 = truUnits.find((t) => t.unit_code === 'TRU-CAR-X4-7500');
  assert.ok(tkS600 && carrier7500);
  assert.equal(tkS600.specs.carb_compliant, undefined);
  assert.equal(carrier7500.specs.carb_compliant, undefined);

  globalThis.localStorage._map.clear();
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);

  const u1 = repo.acquireEquipment(utilReefer, 'RF-001', { reeferUnit: tkS600 });
  assert.equal(u1.trailer_type, 'Reefer');
  assert.equal(u1.reefer_unit_label, 'TK S-600');
  assert.equal(u1.empty_weight_lbs, 13700 + 1948);
  assert.equal(u1.max_payload_lbs, 65000 - (13700 + 1948));
  assert.equal(u1.purchase_snapshot.msrp_usd, 58000 + 25000);
  assert.equal(u1.reefer_fuel_tank_gal, 50);
  assert.equal(u1.reefer_fuel_burn_gph, 0.8);
  assert.equal(u1.reefer_engine_hours, 0);

  const u2 = repo.acquireEquipment(wabashReefer, 'RF-002', { reeferUnit: carrier7500 });
  assert.equal(u2.reefer_unit_label, 'Carrier X4 7500');
  assert.equal(u2.empty_weight_lbs, 14000 + 1805);
  assert.equal(u2.max_payload_lbs, 68000 - (14000 + 1805));
  assert.equal(u2.purchase_snapshot.msrp_usd, 60000 + 25000);

  // Verify index.html tab order: dealer sits between wash and settings
  const html = fs.readFileSync(path.join(__dirname, '../frontend/index.html'), 'utf8');
  const iWash = html.indexOf('data-tab="wash"');
  const iDealer = html.indexOf('data-tab="dealer"');
  const iSettings = html.indexOf('data-tab="settings"');
  assert.ok(iWash > 0 && iDealer > iWash && iSettings > iDealer, 'Expected Dealer tab between Wash and Settings');

  console.log('[PASS] testV340ReeferTrailersAndTruConfig');
}

testV340ReeferTrailersAndTruConfig();


function testV350ReeferOperationsAndTempModes() {
  const truIdx = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/reefer_units/index.json'), 'utf8'));
  const tkS600 = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/reefer_units', truIdx.units[0]), 'utf8'));

  // 1. Default Reefer settings
  assert.equal(defaultSettings.reefer_rate_per_lb_mile, 0.000145);
  assert.equal(defaultSettings.reefer_diesel_price_usd_per_gal, 5.9);
  assert.equal(defaultSettings.reefer_ambient_fuel_burn_gph, 0.2);

  // 2. Schema v13 migration & Reefer capacity backfill
  globalThis.localStorage._map.clear();
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);

  const utilReefer = catalog.find((m) => m.model_code === 'TRL-UTIL-3000R-2022-53-RF');
  const rfUnit = repo.acquireEquipment(utilReefer, 'RF-101', { reeferUnit: tkS600 });
  const trk = repo.state.equipment_units.find((u) => u.category === 'tractor');
  assert.equal(rfUnit.max_volume_cuft, 3720);
  assert.equal(rfUnit.max_pallets, 26);

  // 3. Strict isolation: Reefer cannot haul Dry Van orders
  const dvOrd = {
    load_id: 'LD-DV-ONLY', origin_terminal: 'LA', destination_terminal: 'SD',
    required_trailer_type: 'Dry Van', weight_lbs: 10000, volume_cuft: 800, pallet_count: 6
  };
  assert.equal(canLoadOrder(rfUnit, dvOrd, trk).ok, false);

  // 4. Single-temp compatibility check
  const chilled1 = { load_id: 'LD-RF-C1', origin_terminal: 'LA', destination_terminal: 'SD', required_trailer_type: 'Reefer', temp_mode: 'Chilled', weight_lbs: 15000, volume_cuft: 1000, pallet_count: 8, due_in_hours: 24, revenue_usd: 250 };
  const chilled2 = { load_id: 'LD-RF-C2', origin_terminal: 'LA', destination_terminal: 'SD', required_trailer_type: 'Reefer', temp_mode: 'Chilled', weight_lbs: 15000, volume_cuft: 1000, pallet_count: 8, due_in_hours: 24, revenue_usd: 250 };
  const frozen1 = { load_id: 'LD-RF-F1', origin_terminal: 'LA', destination_terminal: 'SD', required_trailer_type: 'Reefer', temp_mode: 'Frozen', weight_lbs: 10000, volume_cuft: 800, pallet_count: 6, due_in_hours: 24, revenue_usd: 200 };
  const ambient1 = { load_id: 'LD-RF-A1', origin_terminal: 'LA', destination_terminal: 'SD', required_trailer_type: 'Reefer', temp_mode: 'Ambient', weight_lbs: 10000, volume_cuft: 800, pallet_count: 6, due_in_hours: 24, revenue_usd: 200 };

  assert.equal(canLoadOrder({ ...rfUnit, active_temp_mode: 'Chilled' }, frozen1, trk).ok, false);
  assert.equal(canLoadOrder({ ...rfUnit, active_temp_mode: 'Chilled' }, chilled2, trk).ok, true);

  // 5. Batching / consolidation: Chilled+Chilled share 1 trip; Frozen & Ambient stay separate
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const resSame = evaluateDispatchSequence({
    orders: [chilled1, chilled2],
    tractorsInput: [trk], trailersInput: [rfUnit],
    distanceLookup: dist, settings: defaultSettings
  });
  assert.equal(resSame.trips.filter((t) => t.leg_type === 'Loaded').length, 1);
  assert.ok(resSame.total_reefer_fuel_cost_usd > 0);
  // Chilled burn = 0.8 gal/hr; Ambient burn = 0.2 gal/hr -> strictly cheaper fuel
  const resAmb = evaluateDispatchSequence({
    orders: [ambient1],
    tractorsInput: [trk], trailersInput: [rfUnit],
    distanceLookup: dist, settings: defaultSettings
  });
  const resFroz = evaluateDispatchSequence({
    orders: [frozen1],
    tractorsInput: [trk], trailersInput: [rfUnit],
    distanceLookup: dist, settings: defaultSettings
  });
  assert.ok(resAmb.total_reefer_fuel_cost_usd < resFroz.total_reefer_fuel_cost_usd);

  // Mixing Chilled + Frozen MUST NOT consolidate onto the same Loaded leg
  const rfUnit2 = repo.acquireEquipment(utilReefer, 'RF-102', { reeferUnit: tkS600 });
  const trk2 = { ...trk, id: 99, unit_number: 'TRK-099' };
  const resMix = evaluateDispatchSequence({
    orders: [chilled1, frozen1],
    tractorsInput: [trk, trk2], trailersInput: [rfUnit, rfUnit2],
    distanceLookup: dist, settings: defaultSettings
  });
  for (const trip of resMix.trips.filter((t) => t.leg_type === 'Loaded')) {
    const ids = trip.order_ids || [];
    assert.ok(!(ids.includes('LD-RF-C1') && ids.includes('LD-RF-F1')), 'Must not mix Chilled and Frozen on single-temp Reefer');
  }

  console.log('[PASS] testV350ReeferOperationsAndTempModes');
}

testV350ReeferOperationsAndTempModes();


function testV400SimClockAndActiveDispatches() {
  globalThis.localStorage._map.clear();
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.sim_clock.time_scale, 1);
  assert.equal(repo.state.sim_clock.is_paused, false);
  assert.equal(formatSimClock(0), 'Mon, Jan 1 · 00:00');
  assert.equal(formatSimClock(1505), 'Tue, Jan 2 · 01:05');
  assert.equal(formatSimClock(7 * 1440), 'Mon, Jan 8 · 00:00'); // Advances weekday & date
  assert.equal(formatSimClock(6 * 1440 + 1439), 'Sun, Jan 7 · 23:59');
  assert.equal(formatSimClock(0, true), 'Mon, Jan 1 · 00:00:00');
  assert.equal(formatSimClock(1.5, true), 'Mon, Jan 1 · 00:01:30');

  // Pure anchor formula: offline catch-up & negative drift guard
  const t0 = 1_700_000_000_000;
  repo._reanchorClock(0, t0);
  repo.syncClock(t0 - 60000); // negative drift returns anchor_sim_min
  assert.equal(repo.state.sim_clock.sim_time_min, 0);
  repo.syncClock(t0 + 10 * 60000); // +10 real min at 1x
  assert.equal(repo.state.sim_clock.sim_time_min, 10);

  // Self-heal corrupted future anchor timestamp (>5 min ahead)
  repo.state.sim_clock.anchor_real_ts = t0 + 60 * 60000;
  repo.syncClock(t0 + 10 * 60000);
  assert.equal(repo.state.sim_clock.anchor_real_ts, t0 + 10 * 60000);
  // Re-anchor to 10 min for subsequent order/dispatch assertions
  repo._reanchorClock(10, t0 + 10 * 60000);

  // Order records created_at_sim_min & deadline_abs_min
  const ord1 = repo.addOrder({
    load_id: 'LD-CLK-1', commodity: 'Dry Test 1',
    origin_terminal: 'LA', destination_terminal: 'SD',
    weight_lbs: 10000, volume_cuft: 800, pallet_count: 6,
    due_in_hours: 12, required_trailer_type: 'Dry Van',
    road_distance_miles: 120, rate_per_lb_mile: 0.0001, revenue_usd: 120
  });
  assert.equal(ord1.created_at_sim_min, 10);
  assert.equal(ord1.deadline_abs_min, 730);

  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const trkModel = catalog.find((m) => m.category === 'tractor');
  repo.acquireEquipment(trkModel, 'TRK-CLK-2');
  const tractors = repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
  const dvModel = catalog.find((m) => m.trailer_type === 'Dry Van');
  repo.acquireEquipment(dvModel, 'DV-CLK-2');
  const trailers = repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.trailer_type === 'Dry Van' && u.status === 'Available');
  assert.ok(tractors.length >= 2 && trailers.length >= 2);

  // Start dispatch #1 — re-anchors to sim_time_min = 10
  const plan1 = evaluateDispatchSequence({
    orders: [ord1], tractorsInput: [tractors[0]], trailersInput: [trailers[0]],
    distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  const active1 = repo.startDispatch(plan1, t0 + 10 * 60000);
  assert.equal(active1.started_at_min, 10);
  assert.ok(active1.end_at_min > 10);
  assert.equal(repo.state.active_dispatches.length, 1);

  const lockedTrk = repo.state.equipment_units.find((u) => u.id === tractors[0].id);
  const lockedTrl = repo.state.equipment_units.find((u) => u.id === trailers[0].id);
  assert.equal(lockedTrk.status, 'In Transit');
  assert.equal(lockedTrl.status, 'In Transit');
  assert.equal(ord1.status, 'In Progress');

  // Lock guards: cannot archive, enter maintenance, or wash while In Transit
  assert.throws(() => repo.archiveUnit(lockedTrk.id), /In Transit/);
  assert.throws(() => repo.addUnitToMaintenance(lockedTrk.id), /In Transit/);
  assert.throws(() => repo.addUnitToWash(lockedTrk.id, 'truck_wash', terminals), /In Transit/);

  // Live activity badge derivation: Trailer shows Loading/Unloading, Tractor shows Waiting
  const liveAtStart = getLiveUnitActivity(lockedTrk, repo.state.active_dispatches, 10);
  assert.ok(liveAtStart && liveAtStart.text.includes(active1.plan_code));
  const loadingTrip = active1.trips.find((t) => (t.start_min ?? 0) > (t.load_start_min ?? t.start_min ?? 0));
  if (loadingTrip) {
    const midLoad = ((loadingTrip.load_start_min ?? 0) + (loadingTrip.start_min ?? 0)) / 2;
    const trkDuringLoad = getLiveUnitActivity(lockedTrk, repo.state.active_dispatches, midLoad);
    const trlDuringLoad = getLiveUnitActivity(lockedTrl, repo.state.active_dispatches, midLoad);
    assert.ok(trkDuringLoad.text.startsWith('Waiting'), `Expected tractor Waiting during load, got ${trkDuringLoad.text}`);
    assert.ok(trlDuringLoad.text.startsWith('Loading'), `Expected trailer Loading during load, got ${trlDuringLoad.text}`);
  }

  // Concurrent dispatch #2 with idle tractor/trailer
  const ord2 = repo.addOrder({
    load_id: 'LD-CLK-2', commodity: 'Dry Test 2',
    origin_terminal: 'LA', destination_terminal: 'SD',
    weight_lbs: 10000, volume_cuft: 800, pallet_count: 6,
    due_in_hours: 12, required_trailer_type: 'Dry Van',
    road_distance_miles: 120, rate_per_lb_mile: 0.0001, revenue_usd: 120
  });
  const plan2 = evaluateDispatchSequence({
    orders: [ord2], tractorsInput: [tractors[1]], trailersInput: [trailers[1]],
    distanceLookup: dist, settings: { ...defaultSettings, pre_trip_minutes: 0 }
  });
  const active2 = repo.startDispatch(plan2, t0 + 10 * 60000);
  assert.equal(repo.state.active_dispatches.length, 2);
  assert.notEqual(active1.plan_code, active2.plan_code);

  // Next Event jumps strictly forward
  const nextEv = findNextEventMin(repo.state.active_dispatches, 10);
  assert.ok(nextEv != null && nextEv > 10);

  // Advance past completion & verify idempotent settlement
  const settledRes = repo.advanceClock(1000, t0 + 10 * 60000);
  assert.equal(settledRes.settledPlans.length, 2);
  assert.equal(repo.state.active_dispatches.length, 0);
  assert.equal(repo.state.dispatch_history.length, 2);
  assert.equal(lockedTrk.status, 'Available');
  assert.equal(lockedTrl.current_terminal, 'SD');
  assert.equal(lockedTrk.current_terminal, 'LA'); // Day Cab returns home after 120mi LA->SD
  assert.equal(ord1.status, 'Completed');
  assert.equal(ord2.status, 'Completed');
  assert.equal(repo.settleCompletedDispatches().length, 0); // idempotent!

  // Verify pure anchor derivation has zero drift after 60 x 1s ticks & speed changes
  const driftRepo = new StoreRepository({ terminals, catalog, defaultSettings });
  driftRepo.load();
  const baseTs = 1_700_000_000_000;
  driftRepo._reanchorClock(0, baseTs);
  for (let i = 1; i <= 60; i++) driftRepo.syncClock(baseTs + i * 1000);
  assert.equal(driftRepo.state.sim_clock.sim_time_min, 1.0);
  driftRepo.setClockScale(10, baseTs + 60000);
  assert.equal(driftRepo.syncClock(baseTs + 120000).sim_time_min, 11.0); // 1m + 1m*10x
  driftRepo.setClockPaused(true, baseTs + 120000);
  assert.equal(driftRepo.syncClock(baseTs + 600000).sim_time_min, 11.0); // frozen while paused

  console.log('[PASS] testV400SimClockAndActiveDispatches');
}

testV400SimClockAndActiveDispatches();

function testV430TimedExteriorTruckWash() {
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const baseTs = 1_700_000_000_000;
  repo._reanchorClock(0, baseTs);
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.settings.tractor_wash_minutes, 30);
  assert.equal(repo.state.settings.tractor_wash_cost_usd, 52);
  assert.equal(repo.state.settings.trailer_wash_minutes, 25);
  assert.equal(repo.state.settings.trailer_wash_cost_usd, 35);

  const tractor = repo.state.equipment_units.find((u) => u.category === 'tractor' && u.status === 'Available');
  const tankerModel = catalog.find((c) => c.model_code === 'TRL-WAB-BRN-2022-6500-FG');
  const tanker = repo.acquireEquipment(tankerModel, 'TK-TEST-01');
  assert.ok(tractor && tanker, 'Expected available tractor and tanker');

  // Tractor exterior wash: 30 min / $52
  repo.addUnitToWash(tractor.id, 'truck_wash');
  assert.equal(tractor.status, 'Washing');
  const trkWash = repo.runUnitWash(tractor.id, 'Muddy cab', baseTs);
  assert.equal(trkWash.duration_min, 30);
  assert.equal(trkWash.cost_usd, 52);
  assert.equal(trkWash.wash_mode, 'truck_wash');
  assert.ok(tractor.active_wash);
  assert.throws(() => repo.removeUnitFromWash(tractor.id), /wash cycle/i);

  // Advance 20 min: still washing
  let res = repo.advanceClock(20, baseTs);
  assert.equal(res.settledWashes.length, 0);
  assert.ok(tractor.active_wash);

  // Advance 15 min (total 35 min): completes, stays locked awaiting manual release
  res = repo.advanceClock(15, baseTs);
  assert.equal(res.settledWashes.length, 1);
  assert.equal(res.settledWashes[0].wash_mode, 'truck_wash');
  assert.equal(res.settledWashes[0].cost_usd, 52);
  assert.equal(res.settledWashes[0].duration_min, 30);
  assert.equal(tractor.active_wash, undefined);
  assert.equal(tractor.status, 'Washing');
  assert.equal(tractor.exterior_wash_completed, true);

  // Manual release clears flag and unlocks unit
  repo.removeUnitFromWash(tractor.id);
  assert.equal(tractor.status, 'Available');
  assert.equal(tractor.exterior_wash_completed, undefined);

  // Dirty Tanker in exterior Truck Wash: 25 min / $35, must NOT clean interior tank
  tanker.tank_clean_status = 'Dirty';
  repo.addUnitToWash(tanker.id, 'truck_wash');
  const trlWash = repo.runUnitWash(tanker.id, 'Exterior rinse only', baseTs);
  assert.equal(trlWash.duration_min, 25);
  assert.equal(trlWash.cost_usd, 35);
  res = repo.advanceClock(30, baseTs);
  assert.equal(res.settledWashes.length, 1);
  assert.equal(tanker.status, 'Washing');
  assert.equal(tanker.exterior_wash_completed, true);
  assert.equal(tanker.tank_clean_status, 'Dirty'); // exterior wash never cleans tank interior!
  repo.removeUnitFromWash(tanker.id);
  assert.equal(tanker.status, 'Available');
  assert.equal(tanker.tank_clean_status, 'Dirty');

  console.log('[PASS] testV430TimedExteriorTruckWash');
}

testV430TimedExteriorTruckWash();

function testV440TimeWindowsPreTripAndCancel() {
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const baseTs = 1_700_000_000_000;
  repo._reanchorClock(0, baseTs); // Mon · 00:00
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.settings.pre_trip_minutes, 15);

  const dayOpts = buildSimDayOptions(0, 8);
  assert.equal(dayOpts.length, 8);
  assert.equal(dayOpts[0].label, 'Mon, Jan 1 (Today)');
  assert.equal(dayOpts[7].label, 'Mon, Jan 8 (+7d)');
  assert.equal(simAbsMinFromDayHour(1, 8), 1440 + 480);

  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
  const trailers = repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.status === 'Available');

  // Create order with earliest pickup 120 min in future, delivery due 600 min in future
  const ord = repo.addOrder({
    load_id: 'LD-TW-1', commodity: 'Time Window Dry',
    origin_terminal: 'LA', destination_terminal: 'SD',
    weight_lbs: 12000, volume_cuft: 900, pallet_count: 6,
    due_in_hours: 10,
    pickup_at_min: 120,
    delivery_due_min: 600,
    earliest_pickup_min: 120,
    required_trailer_type: 'Dry Van',
    road_distance_miles: 120, rate_per_lb_mile: 0.0001, revenue_usd: 144
  });
  const plan = evaluateDispatchSequence({
    orders: [ord],
    tractorsInput: [tractors[0]],
    trailersInput: [trailers[0]],
    distanceLookup: dist,
    settings: { ...defaultSettings, pre_trip_minutes: 15 }
  });
  const firstTrip = plan.trips[0];
  assert.equal(firstTrip.pre_trip_start_min, 0);
  assert.equal(firstTrip.pre_trip_end_min, 15);
  const loadedPlanTrip = plan.trips.find((t) => t.leg_type === 'Loaded' || !t.is_empty_reposition);
  assert.ok(loadedPlanTrip && loadedPlanTrip.load_start_min >= 120, `Expected loaded leg load_start_min >= 120, got ${loadedPlanTrip?.load_start_min}`);
  assert.ok(loadedPlanTrip.pickup_wait_min >= 0, 'Expected pickup_wait_min recorded');

  const active = repo.startDispatch(plan, baseTs);
  assert.equal(canCancelActiveDispatch(active, 0), true);
  assert.equal(canCancelActiveDispatch(active, 10), true); // during Pre-Trip Check
  const livePt = getLiveUnitActivity(tractors[0], repo.state.active_dispatches, 7.5);
  assert.ok(livePt && livePt.text.startsWith('Pre-Trip Check'), `Expected Pre-Trip Check badge, got ${livePt?.text}`);

  // Cancel while in Pre-Trip Check: releases tractor, trailer, and restores order to Open
  repo.cancelActiveDispatch(active.plan_code, baseTs + 5 * 60000);
  assert.equal(repo.state.active_dispatches.length, 0);
  assert.equal(tractors[0].status, 'Available');
  assert.equal(trailers[0].status, 'Available');
  assert.equal(ord.status, 'Open');

  // Re-start and verify cancellation is blocked once driving/loading begins
  const active2 = repo.startDispatch(plan, baseTs + 5 * 60000);
  const loadedTrip = active2.trips.find((t) => t.leg_type === 'Loaded' || !t.is_empty_reposition);
  assert.equal(canCancelActiveDispatch(active2, loadedTrip.start_min + 1), false);

  const tsStops = buildTractorTerminalStops(plan.tractor_schedules[0]);
  assert.ok(tsStops.some((s) => s.role === 'Pre-Trip' && s.wait_min === 15), 'Expected Pre-Trip stop row');
  const waitCheckStops = buildTractorTerminalStops({
    tractor_unit_number: 'T01',
    legs: [{
      origin_terminal: 'LA', destination_terminal: 'SD',
      pre_trip_start_min: 0, pre_trip_end_min: 15,
      origin_wait_min: 132, pickup_wait_min: 105,
      load_min: 27, load_dock_base_min: 15, load_pallet_min: 12,
      unload_min: 27, unload_dock_base_min: 15, unload_pallet_min: 12,
      start_min: 147, arrive_min: 308, end_min: 335
    }]
  });
  const originWaitStop = waitCheckStops.find((s) => s.role === 'Origin');
  assert.ok(originWaitStop && originWaitStop.breakdown.includes('Wait for Pickup 1h 45m'), `Expected Wait for Pickup 1h 45m, got ${originWaitStop?.breakdown}`);

  console.log('[PASS] testV440TimeWindowsPreTripAndCancel');
}

testV440TimeWindowsPreTripAndCancel();

function testV450PostTripInspection() {
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.load();
  const baseTs = 1_700_000_000_000;
  repo._reanchorClock(0, baseTs);
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.settings.post_trip_minutes, 15);

  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);
  const tractors = repo.state.equipment_units.filter((u) => u.category === 'tractor' && u.status === 'Available');
  const trailers = repo.state.equipment_units.filter((u) => u.category === 'trailer' && u.status === 'Available');
  const ord = repo.addOrder({
    load_id: 'LD-PT-1', commodity: 'Post-Trip Test',
    origin_terminal: 'LA', destination_terminal: 'SD',
    weight_lbs: 12000, volume_cuft: 900, pallet_count: 6,
    due_in_hours: 12, required_trailer_type: 'Dry Van',
    road_distance_miles: 120, rate_per_lb_mile: 0.0001, revenue_usd: 144
  });

  // Run without and with post_trip_minutes=15; order delivery_min & on_time MUST stay identical!
  const planNoPost = evaluateDispatchSequence({
    orders: [ord], tractorsInput: [tractors[0]], trailersInput: [trailers[0]],
    distanceLookup: dist, settings: { ...defaultSettings, post_trip_minutes: 0 }
  });
  const planWithPost = evaluateDispatchSequence({
    orders: [ord], tractorsInput: [tractors[0]], trailersInput: [trailers[0]],
    distanceLookup: dist, settings: { ...defaultSettings, post_trip_minutes: 15 }
  });

  assert.equal(planWithPost.order_schedules[0].delivery_min, planNoPost.order_schedules[0].delivery_min);
  assert.equal(planWithPost.order_schedules[0].late_min, planNoPost.order_schedules[0].late_min);
  assert.equal(planWithPost.order_schedules[0].on_time, planNoPost.order_schedules[0].on_time);

  const lastTrip = planWithPost.trips[planWithPost.trips.length - 1];
  assert.equal(lastTrip.post_trip_start_min, lastTrip.end_min);
  assert.equal(lastTrip.post_trip_end_min, lastTrip.end_min + 15);
  assert.ok(planWithPost.makespan_min >= lastTrip.post_trip_end_min);

  const tsStops = buildTractorTerminalStops(planWithPost.tractor_schedules[0]);
  const ptStop = tsStops.find((s) => s.role === 'Post-Trip');
  assert.ok(ptStop && ptStop.wait_min === 15, 'Expected Post-Trip stop row with 15 min');

  const active = repo.startDispatch(planWithPost, baseTs);
  const activeLast = active.trips[active.trips.length - 1];
  const midPost = activeLast.post_trip_start_min + 7.5;
  const liveBadge = getLiveUnitActivity(tractors[0], repo.state.active_dispatches, midPost);
  assert.ok(liveBadge && liveBadge.text.startsWith('Post-Trip Check'), `Expected Post-Trip Check badge, got ${liveBadge?.text}`);
  assert.equal(canCancelActiveDispatch(active, midPost), false);

  console.log('[PASS] testV450PostTripInspection');
}

testV450PostTripInspection();

function testV451GeneralBatchPermutationAndSingleBol() {
  const routing = new RoutingService(matrix);
  const dist = (a, b) => routing.getDistance(a, b);

  // Case 1: Reefer — T04 + R001 at LB; LD-0084 (SAC->LB, earlier due) & LD-0085 (LB->SF, at current terminal)
  // Optimizer MUST evaluate [LD-0085, LD-0084] (LB->SF->SAC->LB, ~90 mi empty) instead of EDF [LD-0084, LD-0085] (408 mi empty)
  const reeferTractors = [
    { id: 4, unit_number: 'T04', category: 'tractor', cab_type: 'Sleeper', status: 'Available', current_terminal: 'LB', mpg: 6.4, curb_weight_lbs: 19800, gcwr_lbs: 80000 }
  ];
  const reeferTrailers = [
    { id: 14, unit_number: 'R001', category: 'trailer', trailer_type: 'Reefer', status: 'Available', current_terminal: 'LB', empty_weight_lbs: 15648, max_payload_lbs: 49352, max_volume_cuft: 3720, max_pallets: 26, reefer_fuel_burn_gph: 0.8 }
  ];
  const reeferOrders = [
    { id: 84, load_id: 'LD-0084', commodity: 'cream', origin_terminal: 'SAC', destination_terminal: 'LB', weight_lbs: 31000, volume_cuft: 2300, pallet_count: 17, required_trailer_type: 'Reefer', temp_mode: 'Frozen', due_in_hours: 17.8, earliest_pickup_min: 49, revenue_usd: 1644.24 },
    { id: 85, load_id: 'LD-0085', commodity: 'fish', origin_terminal: 'LB', destination_terminal: 'SF', weight_lbs: 20000, volume_cuft: 1500, pallet_count: 10, required_trailer_type: 'Reefer', temp_mode: 'Frozen', due_in_hours: 24.8, earliest_pickup_min: 109, revenue_usd: 1053.26 }
  ];
  const bestReefer = evaluateDispatchSequence({
    orders: reeferOrders,
    tractorsInput: reeferTractors,
    trailersInput: reeferTrailers,
    distanceLookup: dist,
    settings: defaultSettings
  });
  const loadedSeq = bestReefer.trips.filter((t) => t.leg_type === 'Loaded').map((t) => (t.order_ids || [])[0]);
  assert.deepEqual(loadedSeq, ['LD-0085', 'LD-0084'], `Expected [LD-0085, LD-0084] (nearest-origin first), got ${JSON.stringify(loadedSeq)}`);
  const reeferEmptyMi = bestReefer.trips.reduce((s, t) => s + (Number(t.empty_miles) || 0), 0);
  assert.ok(reeferEmptyMi < 150, `Expected <150 empty mi (SF->SAC), got ${reeferEmptyMi}`);
  assert.equal(bestReefer.late_order_count, 1, `Expected only 1 late order instead of 2, got ${bestReefer.late_order_count}`);

  // Verify single Check-in/BOL per terminal stop (no phantom Wait 0h 15m)
  const stops = buildTractorTerminalStops(bestReefer.tractor_schedules[0]);
  const sfStop = stops.find((s) => s.role === 'Intermediate' && s.terminal === 'SF');
  assert.ok(sfStop, 'Expected SF intermediate stop');
  assert.ok(!sfStop.breakdown.includes('Wait 0h 15m'), `Unexpected phantom Wait 0h 15m in SF stop breakdown: ${sfStop.breakdown}`);

  // Case 2: Same general rule works identically for Dry Van!
  const dvTractors = [
    { id: 1, unit_number: 'T01', category: 'tractor', cab_type: 'Sleeper', status: 'Available', current_terminal: 'LB', mpg: 6.4, curb_weight_lbs: 19800, gcwr_lbs: 80000 }
  ];
  const dvTrailers = [
    { id: 11, unit_number: 'D001', category: 'trailer', trailer_type: 'Dry Van', status: 'Available', current_terminal: 'LB', empty_weight_lbs: 12380, max_payload_lbs: 52620, max_volume_cuft: 4066, max_pallets: 26 }
  ];
  const dvOrders = [
    { id: 101, load_id: 'LD-DV-1', commodity: 'boxes', origin_terminal: 'SAC', destination_terminal: 'LB', weight_lbs: 30000, volume_cuft: 2200, pallet_count: 16, required_trailer_type: 'Dry Van', dedicated_only: true, due_in_hours: 18, revenue_usd: 1500 },
    { id: 102, load_id: 'LD-DV-2', commodity: 'paper', origin_terminal: 'LB', destination_terminal: 'SF', weight_lbs: 20000, volume_cuft: 1400, pallet_count: 10, required_trailer_type: 'Dry Van', dedicated_only: true, due_in_hours: 25, revenue_usd: 1000 }
  ];
  const bestDv = evaluateDispatchSequence({
    orders: dvOrders,
    tractorsInput: dvTractors,
    trailersInput: dvTrailers,
    distanceLookup: dist,
    settings: defaultSettings
  });
  const dvSeq = bestDv.trips.filter((t) => t.leg_type === 'Loaded').map((t) => (t.order_ids || [])[0]);
  assert.deepEqual(dvSeq, ['LD-DV-2', 'LD-DV-1'], `Expected Dry Van [LD-DV-2, LD-DV-1], got ${JSON.stringify(dvSeq)}`);

  console.log(`[PASS] testV451GeneralBatchPermutationAndSingleBol (empty=${reeferEmptyMi}mi, profit=$${bestReefer.total_estimated_profit_usd})`);
}

testV451GeneralBatchPermutationAndSingleBol();

console.log('All JS integration tests passed.');

function testV460OdometerPmAndTruService() {
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.state = repo.createInitialState();
  repo.save();
  assert.equal(repo.state.schema_version, 22);
  assert.equal(repo.state.settings.tractor_pm_minutes, 180);
  assert.equal(repo.state.settings.tractor_pm_cost_usd, 450);
  assert.equal(repo.state.settings.trailer_pm_minutes, 120);
  assert.equal(repo.state.settings.trailer_pm_cost_usd, 250);
  assert.equal(repo.state.settings.tru_pm_minutes, 120);
  assert.equal(repo.state.settings.tru_pm_cost_usd, 350);

  const trk = repo.state.equipment_units.find((u) => u.category === 'tractor');
  assert.ok(trk);
  const reeferModel = catalog.find((m) => m.category === 'trailer' && m.trailer_type === 'Reefer');
  assert.ok(reeferModel);
  const rfr = repo.acquireEquipment(reeferModel, 'RFR-PM1');
  assert.equal(Number(rfr.odometer_miles || 0), 0);
  assert.equal(Number(rfr.tru_engine_hours || 0), 0);

  // Add Frozen + Ambient Reefer orders and settle dispatches
  const ordFrozen = repo.addOrder({
    load_id: 'LD-TRU-1',
    commodity: 'Ice Cream',
    origin_terminal: 'LA',
    destination_terminal: 'SF',
    required_trailer_type: 'Reefer',
    temp_mode: 'Frozen',
    weight_lbs: 20000,
    volume_cuft: 1000,
    pallets: 10,
    allow_consolidation: false
  });
  const plan1 = {
    plan_kind: 'Freight Dispatch',
    trips: [{
      tractor_unit_id: trk.id,
      tractor_unit_number: trk.unit_number,
      trailer_unit_id: rfr.id,
      trailer_unit_number: rfr.unit_number,
      origin_terminal: 'LA',
      destination_terminal: 'SF',
      leg_type: 'Loaded',
      empty_miles: 20,
      loaded_miles: 380,
      load_start_min: 0,
      start_min: 30,
      arrive_min: 510,
      end_min: 540,
      drive_min: 480,
      unload_min: 30,
      order_ids: [ordFrozen.load_id]
    }]
  };
  repo.startDispatch(plan1, Date.now());
  repo.advanceClock(600, Date.now());
  assert.equal(trk.odometer_miles, 400);
  assert.equal(rfr.odometer_miles, 400);
  // Frozen: (480 + 30 + 30) / 60 * 1.0 = 9.0 hrs
  assert.equal(rfr.tru_engine_hours, 9);

  // Ambient order: 25% TRU hours
  const ordAmb = repo.addOrder({
    load_id: 'LD-TRU-2',
    commodity: 'Produce',
    origin_terminal: 'SF',
    destination_terminal: 'LA',
    required_trailer_type: 'Reefer',
    temp_mode: 'Ambient',
    weight_lbs: 10000,
    volume_cuft: 600,
    pallets: 6,
    allow_consolidation: false
  });
  const plan2 = {
    plan_kind: 'Freight Dispatch',
    trips: [{
      tractor_unit_id: trk.id,
      tractor_unit_number: trk.unit_number,
      trailer_unit_id: rfr.id,
      trailer_unit_number: rfr.unit_number,
      origin_terminal: 'SF',
      destination_terminal: 'LA',
      leg_type: 'Loaded',
      empty_miles: 0,
      loaded_miles: 380,
      load_start_min: 0,
      start_min: 30,
      arrive_min: 450,
      end_min: 480,
      drive_min: 420,
      unload_min: 30,
      order_ids: [ordAmb.load_id]
    }]
  };
  repo.startDispatch(plan2, Date.now());
  repo.advanceClock(600, Date.now());
  assert.equal(trk.odometer_miles, 780);
  assert.equal(rfr.odometer_miles, 780);
  // Ambient: (420 + 30 + 30) / 60 * 0.25 = 2.0 hrs -> total 11.0 hrs
  assert.equal(rfr.tru_engine_hours, 11);

  // Timed TRU Service (independent from chassis PM)
  repo.addUnitToMaintenance(rfr.id);
  const truStart = repo.runUnitMaintenance(rfr.id, 'tru_service', 'Oil & filter', Date.now());
  assert.equal(truStart.status, 'In Progress');
  assert.throws(() => repo.removeUnitFromMaintenance(rfr.id));
  const truAdv = repo.advanceToNextEvent(Date.now());
  assert.equal(truAdv.advanced, true);
  assert.equal(truAdv.settledMaintenances.length, 1);
  assert.equal(rfr.status, 'Maintenance'); // manual release
  assert.equal(rfr.last_tru_pm_hours, 11);
  assert.equal(Number(rfr.last_pm_miles || 0), 0); // chassis PM NOT reset by TRU service!
  assert.equal(rfr.tru_service_completed, true);

  // Now run chassis PM service on same Reefer
  const pmStart = repo.runUnitMaintenance(rfr.id, 'pm', 'Annual chassis PM', Date.now());
  assert.equal(pmStart.status, 'In Progress');
  const pmAdv = repo.advanceToNextEvent(Date.now());
  assert.equal(pmAdv.settledMaintenances.length, 1);
  assert.equal(rfr.last_pm_miles, 780);
  assert.equal(rfr.maintenance_completed, true);

  // Manual release
  repo.removeUnitFromMaintenance(rfr.id);
  assert.equal(rfr.status, 'Available');
  assert.equal(rfr.maintenance_completed, undefined);
  assert.equal(rfr.tru_service_completed, undefined);
  console.log('[PASS] testV460OdometerPmAndTruService');
}

testV460OdometerPmAndTruService();

import { computeNextMonthDeltaMinutes, calendarFromAbsDay } from '../frontend/js/services/clockService.js';

function testV470CalendarSkipCargoValueAndLoadId() {
  // 1. Calendar formatting (no year, fixed 28-day Feb)
  assert.equal(formatSimClock(0, false), 'Mon, Jan 1 · 00:00');
  const jan31Min = 30 * 1440 + 14 * 60 + 30;
  assert.equal(formatSimClock(jan31Min, false), 'Wed, Jan 31 · 14:30');
  const febDelta = computeNextMonthDeltaMinutes(jan31Min);
  assert.equal(formatSimClock(jan31Min + febDelta, false), 'Wed, Feb 28 · 14:30'); // clamped

  const mar31Min = (31 + 28 + 30) * 1440;
  const aprDelta = computeNextMonthDeltaMinutes(mar31Min);
  const aprCal = calendarFromAbsDay((mar31Min + aprDelta) / 1440);
  assert.equal(aprCal.monthName, 'Apr');
  assert.equal(aprCal.dayOfMonth, 30);

  // Dec 15 -> Jan 15 (year wrap, 365 days)
  const dec15Min = (365 - 17) * 1440;
  const janDelta = computeNextMonthDeltaMinutes(dec15Min);
  const janCal = calendarFromAbsDay((dec15Min + janDelta) / 1440);
  assert.equal(janCal.monthName, 'Jan');
  assert.equal(janCal.dayOfMonth, 15);

  // 2. Default declared_value_usd = 1000 & inline Load ID rename
  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.state = repo.createInitialState();
  repo.save();
  assert.equal(repo.state.schema_version, 22);

  const ord1 = repo.addOrder({
    commodity: 'Electronics',
    origin_terminal: 'LA',
    destination_terminal: 'SF',
    required_trailer_type: 'Dry Van',
    weight_lbs: 15000,
    volume_cuft: 1000,
    pallet_count: 10,
    road_distance_miles: 380,
    rate_per_lb_mile: 0.0001,
    revenue_usd: 570
  });
  assert.equal(ord1.declared_value_usd, 1000);
  const ord2 = repo.addOrder({
    commodity: 'Books',
    origin_terminal: 'SF',
    destination_terminal: 'LA',
    required_trailer_type: 'Dry Van',
    weight_lbs: 10000,
    volume_cuft: 800,
    pallet_count: 8,
    road_distance_miles: 380,
    rate_per_lb_mile: 0.0001,
    revenue_usd: 380,
    declared_value_usd: 25000
  });
  assert.equal(ord2.declared_value_usd, 25000);

  // Inline Load ID rename + duplicate protection
  repo.updateOrderLoadId(ord1.id, 'PO-9001');
  assert.equal(ord1.load_id, 'PO-9001');
  assert.throws(() => repo.updateOrderLoadId(ord2.id, 'PO-9001'), /already exists/i);
  assert.throws(() => repo.updateOrderLoadId(ord2.id, '   '), /cannot be empty/i);

  console.log('[PASS] testV470CalendarSkipCargoValueAndLoadId');
}

testV470CalendarSkipCargoValueAndLoadId();

async function testV480LoadBoardAndCommodities() {
  const fs = await import('node:fs');
  const commoditiesRaw = JSON.parse(fs.readFileSync('data/commodities.json', 'utf8'));
  const commodities = Array.isArray(commoditiesRaw) ? commoditiesRaw : commoditiesRaw.commodities;
  const routing = new RoutingService(JSON.parse(fs.readFileSync('data/mileage_ca_matrix.json', 'utf8')));
  const terminalsData = JSON.parse(fs.readFileSync('data/terminals_ca.json', 'utf8'));
  const terminals = Array.isArray(terminalsData) ? terminalsData : terminalsData.terminals;

  const {
    LOAD_BOARD_MIN_SIZE,
    LOAD_BOARD_MAX_SIZE,
    LOAD_BOARD_REFILL_INTERVAL_MIN,
    computeLoadMinPhysicalMin
  } = await import('../frontend/js/services/loadBoardService.js');

  assert.equal(commodities.length, 128, 'Expected 128 California commodities in data/commodities.json');
  assert.equal(commodities.filter((c) => c.trailer_type === 'Dry Van').length, 61);
  assert.equal(commodities.filter((c) => c.trailer_type === 'Reefer').length, 39);
  assert.equal(commodities.filter((c) => c.trailer_type === 'Tanker').length, 12);
  const hasDryVan = commodities.some((c) => c.trailer_type === 'Dry Van');
  const hasReefer = commodities.some((c) => c.trailer_type === 'Reefer');
  const hasTanker = commodities.some((c) => c.trailer_type === 'Tanker');
  assert.ok(hasDryVan && hasReefer && hasTanker, 'Commodities must cover Dry Van, Reefer, and Tanker');

  // Seeded deterministic PRNG
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const repo = new StoreRepository({ terminals, catalog, defaultSettings });
  repo.state = repo.createInitialState();
  repo._reanchorClock(0, Date.now());
  repo.state.sim_clock.is_paused = true;
  repo.save();

  assert.equal(repo.state.schema_version, 22);

  const synced = repo.syncLoadBoardNow({ commodities, routing, terminals, rng }).board;
  assert.ok(synced.loads.length >= LOAD_BOARD_MIN_SIZE && synced.loads.length <= LOAD_BOARD_MAX_SIZE,
    `Expected pool size ${LOAD_BOARD_MIN_SIZE}-${LOAD_BOARD_MAX_SIZE}, got ${synced.loads.length}`);

  const simNow = repo.state.sim_clock.anchor_sim_min;
  for (const load of synced.loads) {
    assert.ok(load.origin_terminal !== load.destination_terminal, 'Origin and destination must differ');
    assert.ok(load.road_distance_miles > 0, 'Road distance must come from routing matrix');
    assert.ok(load.earliest_pickup_min >= simNow && load.earliest_pickup_min <= simNow + 1080 + 1e-6,
      `Earliest pickup must be within 18h: ${load.earliest_pickup_min}`);
    const minPhys = computeLoadMinPhysicalMin(load, repo.state.settings);
    assert.ok(load.delivery_due_min >= load.earliest_pickup_min + minPhys + 60 - 1e-3,
      `Delivery due must be >= earliest + minPhys + 60m for ${load.commodity}`);
    assert.ok(load.expires_at_min >= simNow + 20 - 1e-3 && load.expires_at_min <= simNow + 240 + 1e-3,
      `TTL must be 20-240m (tiered by pickup horizon): ${load.expires_at_min}`);
    assert.ok(load.weight_lbs > 0 && load.weight_lbs <= 46000,
      `Weight must be GCWR-safe (<= 46,000 lbs): ${load.weight_lbs}`);
    if (load.required_trailer_type === 'Tanker') {
      assert.equal(load.dedicated_only, true, 'Tanker loads must always be Dedicated');
      assert.ok(load.volume_gal > 0, 'Tanker loads must specify volume_gal');
    }
  }

  // Advance past expiry of the first load and verify expiry + refill
  const firstOffer = synced.loads[0];
  const expiredBoardId = firstOffer.board_id;
  repo._reanchorClock(firstOffer.expires_at_min + LOAD_BOARD_REFILL_INTERVAL_MIN + 1, Date.now());
  repo.save();

  assert.throws(() => repo.acceptLoadBoardOffer(expiredBoardId), /expired|no longer available/i);

  const refilled = repo.syncLoadBoardNow({ commodities, routing, terminals, rng }).board;
  assert.ok(!refilled.loads.some((l) => l.board_id === expiredBoardId), 'Expired load should be removed');
  assert.ok(refilled.loads.length >= LOAD_BOARD_MIN_SIZE && refilled.loads.length <= LOAD_BOARD_MAX_SIZE,
    `Refilled pool size should stay ${LOAD_BOARD_MIN_SIZE}-${LOAD_BOARD_MAX_SIZE}`);

  // Accept a valid load and verify it moves into Open orders with auto LD-xxxx
  const pick = refilled.loads[0];
  const beforeCount = refilled.loads.length;
  const accepted = repo.acceptLoadBoardOffer(pick.board_id);
  assert.ok(/^LD-\d{4,}$/.test(accepted.load_id), `Expected auto LD-xxxx, got ${accepted.load_id}`);
  assert.equal(accepted.commodity, pick.commodity);
  assert.equal(accepted.declared_value_usd, pick.declared_value_usd);
  assert.equal(accepted.status, 'Open');
  assert.equal(repo.state.load_board.loads.length, beforeCount - 1, 'Accepted load must leave the Load Board');


  // V4.8.1: Same sim_time_min (paused reload) must NEVER reshuffle or refill even after accepting a load
  const countAfterAccept = repo.state.load_board.loads.length;
  const idsAfterAccept = repo.state.load_board.loads.map((l) => l.board_id).join(',');
  const noopRes = repo.syncLoadBoardNow({ commodities, routing, terminals, rng });
  assert.equal(noopRes.changed, false, 'Paused reload at same sim_time_min must not change Load Board');
  assert.equal(repo.state.load_board.loads.length, countAfterAccept, 'Paused reload must not refill accepted slots');
  assert.equal(repo.state.load_board.loads.map((l) => l.board_id).join(','), idsAfterAccept, 'Load IDs must stay identical when paused');


  // V4.8.2: Returning an accepted Load Board order puts it back on the board with a fresh hidden claim TTL
  assert.equal(accepted.source, 'load_board', 'Accepted offer must be tagged source=load_board');
  const lbLenBeforeReturn = repo.state.load_board.loads.length;
  const returned = repo.deleteOrder(accepted.id, Date.now(), rng);
  assert.equal(returned.returned_to_board, true, 'Valid load_board order must return to pool');
  assert.equal(repo.state.load_board.loads.length, lbLenBeforeReturn + 1, 'Returned load must reappear on Load Board');
  const reListed = repo.state.load_board.loads.find((l) => l.board_id === returned.returned_board_id);
  assert.ok(reListed && reListed.expires_at_min > repo.state.sim_clock.sim_time_min, 'Returned load must have a fresh future hidden claim time');

  // V4.8.2: Deleting a manual order removes it permanently without polluting Load Board
  const manualOrd = repo.addOrder({
    commodity: 'Office Supplies',
    origin_terminal: 'LA',
    destination_terminal: 'SD',
    required_trailer_type: 'Dry Van',
    weight_lbs: 10000,
    volume_cuft: 800,
    pallet_count: 8,
    road_distance_miles: 120.8,
    rate_per_lb_mile: 0.0001,
    revenue_usd: 120.8
  });
  const lbLenBeforeManualDel = repo.state.load_board.loads.length;
  const manualRemoved = repo.deleteOrder(manualOrd.id);
  assert.equal(manualRemoved.returned_to_board, false, 'Manual order must NOT return to Load Board');
  assert.equal(repo.state.load_board.loads.length, lbLenBeforeManualDel, 'Load Board count unchanged after deleting manual order');

  // V4.8.2: Returning an expired Load Board order drops it without creating a zombie load
  const pick2 = repo.state.load_board.loads[0];
  const accepted2 = repo.acceptLoadBoardOffer(pick2.board_id);
  repo._reanchorClock(Number(accepted2.earliest_pickup_min) + 10, Date.now());
  repo.save();
  const lbLenBeforeExpReturn = repo.state.load_board.loads.length;
  const expRemoved = repo.deleteOrder(accepted2.id);
  assert.equal(expRemoved.returned_to_board, false, 'Expired load_board order must not be re-listed');
  assert.equal(expRemoved.return_reason, 'expired', 'Should report expired return reason');
  assert.equal(repo.state.load_board.loads.length, lbLenBeforeExpReturn, 'No zombie load added to Load Board');


  // V4.9.0: Stockton terminal (STK), 28 routes, 2003 International 9100i starter tractor
  const stk = terminals.find((t) => t.code === 'STK');
  assert.ok(stk && stk.has_truck_wash && stk.has_tank_washout, 'STK must exist with truck wash and food-grade tank washout');
  assert.equal(terminals.length, 8, 'Expected 8 California terminals including STK');
  assert.equal(routing.getDistance('STK', 'SD').distance_miles, 459, 'STK <-> SD must be 459 mi');
  assert.equal(routing.getDistance('STK', 'LA').distance_miles, 339, 'STK <-> LA must be 339 mi');
  assert.equal(routing.getDistance('STK', 'SAC').distance_miles, 48, 'STK <-> SAC must be 48 mi');
  const starterTractor = repo.state.equipment_units.find((u) => u.category === 'tractor');
  assert.equal(starterTractor?.model_code, 'TRAC-INT-9100I-2003-DC', 'Default starter tractor must be 2003 International 9100i (Day Cab)');
  assert.equal(starterTractor?.cab_type, 'Day Cab');
  assert.equal(starterTractor?.mpg, 5.4);

  console.log('[PASS] testV480LoadBoardAndCommodities');
}

await testV480LoadBoardAndCommodities();

function testV492PdpEmptyRepositionFix() {
  const routing = new RoutingService(matrix);
  const tractors = [
    { id: 2, unit_number: 'T02', category: 'tractor', cab_type: 'Day Cab', current_terminal: 'SAC', status: 'Available', mpg: 6.8, curb_weight_lbs: 16800, gcwr_lbs: 80000 },
    { id: 4, unit_number: 'T04', category: 'tractor', cab_type: 'Day Cab', current_terminal: 'LB', status: 'Available', mpg: 6.0, curb_weight_lbs: 16500, gcwr_lbs: 80000 }
  ];
  const trailers = [
    { id: 1, unit_number: 'R001', category: 'trailer', trailer_type: 'Reefer', current_terminal: 'LB', status: 'Available', empty_weight_lbs: 15800, gvwr_lbs: 68000, max_payload_lbs: 44000, max_volume_cuft: 3200, max_pallets: 26, tru_fuel_burn_gph: 0.8, has_side_skirt: false, skirt_fuel_bonus_pct: 0 }
  ];
  const orders = [
    { id: 91, load_id: 'LD-0091', commodity: 'Chilled Chicken', required_trailer_type: 'Reefer', temp_mode: 'Chilled', dedicated_only: false, origin_terminal: 'FRS', destination_terminal: 'SAC', weight_lbs: 16900, volume_cuft: 950, pallet_count: 12, road_distance_miles: 169.6, revenue_usd: 372.61, earliest_pickup_min: 74, due_in_hours: 9.8 },
    { id: 92, load_id: 'LD-0092', commodity: 'Chilled Flowers', required_trailer_type: 'Reefer', temp_mode: 'Chilled', dedicated_only: false, origin_terminal: 'LA', destination_terminal: 'SAC', weight_lbs: 5800, volume_cuft: 1150, pallet_count: 10, road_distance_miles: 380.0, revenue_usd: 286.52, earliest_pickup_min: 2, due_in_hours: 15.15 }
  ];
  const res = evaluateDispatchSequence({
    orders,
    tractorsInput: tractors,
    trailersInput: trailers,
    distanceLookup: (a, b) => routing.getDistance(a, b),
    settings: defaultSettings
  });
  assert.ok(/PDP/i.test(res.algorithm_name), `Expected PDP route to win, got: ${res.algorithm_name}`);
  const chain = res.trips.map((t) => `${t.origin_terminal}->${t.destination_terminal}`).join(' | ');
  assert.equal(chain, 'LB->LA | LA->FRS | FRS->SAC', `Expected LB->LA->FRS->SAC chain, got: ${chain}`);
  console.log('[PASS] testV492PdpEmptyRepositionFix');
}

testV492PdpEmptyRepositionFix();

function testV4100GrainTrailerAndCommodities() {
  assert.ok(DEDICATED_TRAILER_TYPES.has('Grain'), 'Grain must be strictly Dedicated');
  assert.equal(isDedicatedOrder({ required_trailer_type: 'Grain', dedicated_only: false }), true, 'isDedicatedOrder must return true for Grain even if dedicated_only is false');

  const grain41 = catalog.find((m) => m.model_code === 'TRL-WIL-PS-2017-41-GR');
  const grain50 = catalog.find((m) => m.model_code === 'TRL-WIL-PS-2017-50-SP-GR');
  assert.ok(grain41 && grain41.trailer_type === 'Grain' && grain41.specs.max_pallets_48x40 === 0, '2017 Wilson Pacesetter 41 ft must exist as Grain trailer with 0 pallets');
  assert.equal(grain41.specs.empty_weight_lbs, 8960);
  assert.equal(grain41.specs.volume_cuft, 1457);
  assert.equal(grain41.trailer_subtype ?? null, null, '41 ft Pacesetter must not have a 3rd axle subtype badge');
  assert.ok(grain50 && grain50.trailer_type === 'Grain' && (grain50.trailer_subtype ?? null) === null && grain50.specs.max_pallets_48x40 === 0, '2017 Wilson Pacesetter 50 ft DWH-600 must exist with no 3rd axle subtype badge');
  // Verify 41' and 50' are interchangeable except when volume exceeds 41' water-level capacity (1,457 cu ft)
  const trl41 = { id: 101, unit_number: 'G41', category: 'trailer', trailer_type: 'Grain', status: 'Available', current_terminal: 'STK', empty_weight_lbs: 8960, gvwr_lbs: 65000, max_payload_lbs: 56040, max_volume_cuft: 1457, max_pallets: 0 };
  const trl50 = { id: 102, unit_number: 'G50', category: 'trailer', trailer_type: 'Grain', status: 'Available', current_terminal: 'STK', empty_weight_lbs: 11500, gvwr_lbs: 68000, max_payload_lbs: 56500, max_volume_cuft: 1780, max_pallets: 0 };
  const bigGrainOrd = { required_trailer_type: 'Grain', dedicated_only: true, origin_terminal: 'STK', weight_lbs: 36000, volume_cuft: 1600, pallet_count: 0 };
  assert.equal(canLoadOrder(trl41, bigGrainOrd).ok, false, '41 ft hopper must reject 1,600 cu ft Grain order');
  assert.equal(canLoadOrder(trl50, bigGrainOrd).ok, true, '50 ft hopper must accept 1,600 cu ft Grain order');
  assert.equal(grain50.specs.volume_cuft, 1780);

  assert.equal(getRateForTrailerType('Grain', defaultSettings), 0.000125, 'Default Grain rate must be 0.000125 $/lb/mi');
  const commRaw = loadJson('data/commodities.json');
  const grainComms = commRaw.commodities.filter((c) => c.trailer_type === 'Grain');
  assert.ok(grainComms.length >= 16, `Expected >= 16 Grain commodities, got ${grainComms.length}`);
  for (const c of grainComms) {
    assert.equal(c.dedicated_only, true, `${c.id} must be dedicated_only`);
    assert.equal(c.load_class, 'FTL', `${c.id} must be FTL`);
  }

  const routing = new RoutingService(matrix);
  const offer = generateLoadOffer(999, {
    commodities: grainComms,
    routing,
    terminals,
    settings: defaultSettings,
    simTimeMin: 0,
    rng: () => 0.5
  });
  assert.ok(offer, 'generateLoadOffer must produce a Grain load');
  assert.equal(offer.required_trailer_type, 'Grain');
  assert.equal(offer.pallet_count, 0, 'Grain offer must have 0 pallets');
  assert.equal(offer.dedicated_only, true, 'Grain offer must be dedicated_only');
  assert.ok(offer.weight_lbs > 0 && offer.weight_lbs <= 46000, `Grain weight out of safe range: ${offer.weight_lbs}`);
  assert.ok(offer.volume_cuft > 0 && offer.volume_cuft <= 1457, `Grain cuft must fit 41' Pacesetter: ${offer.volume_cuft}`);
  assert.ok(offer.revenue_usd > 0, 'Grain offer revenue must be positive');

  console.log('[PASS] testV4100GrainTrailerAndCommodities');
}

testV4100GrainTrailerAndCommodities();

function testV4110CascadiaLineupAnd9100iMpg() {
  assert.equal(catalog.length, 18, `Expected 18 total vehicle models, got ${catalog.length}`);
  const i9100 = catalog.find((m) => m.model_code === 'TRAC-INT-9100I-2003-DC');
  assert.equal(i9100?.specs?.mpg, 5.4, '2003 International 9100i MPG must be updated to 5.4');

  const expected = [
    ['TRAC-FL-CAS-2018-SL', 6.6, 'Sleeper'],
    ['TRAC-FL-CAS-2026-SL', 7.3, 'Sleeper'],
    ['TRAC-FL-CAS-2026-DC', 7.5, 'Day Cab'],
    ['TRAC-FL-CAS-2012-SL', 5.8, 'Sleeper'],
    ['TRAC-FL-CAS-2012-DC', 6.0, 'Day Cab'],
  ];
  for (const [code, mpg, cab] of expected) {
    const m = catalog.find((x) => x.model_code === code);
    assert.ok(m, `Missing model ${code}`);
    assert.equal(m.specs.mpg, mpg, `${code} MPG mismatch`);
    assert.equal(m.cab_type, cab, `${code} cab_type mismatch`);
  }
  console.log('[PASS] testV4110CascadiaLineupAnd9100iMpg');
}

testV4110CascadiaLineupAnd9100iMpg();

function testV4111PolarTanker7000() {
  const pol = catalog.find((m) => m.model_code === 'TRL-POL-3A-2021-7000-FG');
  assert.ok(pol, '2021 Polar 3A Sanitary 7000 gal must exist');
  assert.equal(pol.trailer_type, 'Tanker');
  assert.equal(pol.trailer_subtype, 'Food Grade');
  assert.equal(pol.specs.compartments, 1);
  assert.equal(pol.specs.volume_gal, 7000);
  assert.equal(pol.specs.msrp_usd, 99000);
  console.log('[PASS] testV4111PolarTanker7000');
}

testV4111PolarTanker7000();

function testV500RoadGraphAndLogisticsTerminals() {
  const roadIndex = loadJson('data/roads/index.json');
  const roadStates = roadIndex.states.map((st) => loadJson(`data/roads/states/${st}.json`));
  const restFiles = roadIndex.rest_areas_files.map((rf) => loadJson(`data/roads/${rf}`));
  const graph = new RoadGraphService().loadFromStates(roadIndex, roadStates, restFiles);

  assert.ok(graph.nodes.size >= 250, `Expected >=250 nodes, got ${graph.nodes.size}`);
  assert.ok(graph.edges.size >= 500, `Expected >=500 directed edges, got ${graph.edges.size}`);
  assert.equal(graph.restAreas.length, 20, 'Expected 20 California rest areas');
  for (const b of ['BORDER_CA_OR_I5', 'BORDER_CA_NV_I80', 'BORDER_CA_NV_I15', 'BORDER_CA_AZ_I40', 'BORDER_CA_AZ_I10', 'BORDER_CA_AZ_I8']) {
    assert.ok(graph.borderNodes.has(b), `Missing interstate border node ${b}`);
  }

  for (const t of terminals) {
    assert.ok(t.logistics_zone, `Terminal ${t.code} must be relocated to a logistics_zone`);
  }

  // All 8 x 7 = 56 ordered terminal pairs must be connected
  let pairs = 0;
  for (const a of terminals) {
    for (const b of terminals) {
      if (a.code === b.code) continue;
      const p = graph.findShortestPath(a.code, b.code, { mode: 'distance' });
      assert.ok(p.distance_miles > 0 && p.travel_minutes > 0 && p.edges.length > 0, `Path ${a.code}->${b.code} failed`);
      pairs++;
    }
  }
  assert.equal(pairs, 56);

  // Reroute test: close one edge on LA -> SAC shortest path and verify alternate path works
  const basePath = graph.findShortestPath('LA', 'SAC', { mode: 'time' });
  const midEdge = basePath.edges[Math.floor(basePath.edges.length / 2)];
  const overrides = new Map([[midEdge.id, { is_closed: true }]]);
  const altPath = graph.findShortestPath('LA', 'SAC', { mode: 'time', edgeOverrides: overrides });
  assert.ok(!altPath.edges.some((e) => e.id === midEdge.id), 'Rerouted path must avoid closed edge');

  // Backend position interpolation (no truck markers on map yet)
  const pos = graph.getPositionAlongPath(basePath, 50);
  assert.ok(pos && pos.highway && pos.direction && Number.isFinite(pos.lat) && Number.isFinite(pos.lng), 'Position interpolation failed');
  console.log(`[PASS] testV500RoadGraphAndLogisticsTerminals (nodes=${graph.nodes.size}, edges=${graph.edges.size}, LA->SAC=${basePath.distance_miles}mi/${basePath.travel_minutes}m, alt=${altPath.distance_miles}mi)`);
}


async function testV510LiveTrafficAndMapPolish() {
  const dataDir = path.join(ROOT, 'data');
  const roadIndex = JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', 'index.json'), 'utf8'));
  const roadStates = roadIndex.states.map((st) => JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', 'states', `${st}.json`), 'utf8')));
  const restAreaFiles = roadIndex.rest_areas_files.map((rf) => JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', rf), 'utf8')));
  const graph = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);

  // Verify traffic period calendar classification (0=Mon 00:00)
  assert.strictEqual(getTrafficPeriod(3 * 60), 'night');           // Mon 03:00
  assert.strictEqual(getTrafficPeriod(8 * 60), 'am_peak');         // Mon 08:00
  assert.strictEqual(getTrafficPeriod(17 * 60), 'pm_peak');        // Mon 17:00
  assert.strictEqual(getTrafficPeriod(5 * 1440 + 14 * 60), 'weekend_mid'); // Sat 14:00

  // Deterministic RNG check: initial steady-state jump at Mon 17:00 PM peak
  let seed = 42;
  const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const initRes = advanceTrafficTo(graph, null, 17 * 60, rng);
  assert.strictEqual(initRes.changed, true);
  assert.strictEqual(initRes.mode, 'steady_jump');
  const peakSum = getTrafficSummary(graph);
  assert.ok(peakSum.slow + peakSum.congested > 0, 'Expected some slow/congested edges during weekday PM peak');

  // <10-min delta is a no-op (V5.9.0 10-min traffic tick)
  const noopRes = advanceTrafficTo(graph, initRes.tickMin, initRes.tickMin + 5, rng);
  assert.strictEqual(noopRes.changed, false);

  // 10-min step advances smoothly via Markov chain
  const stepRes = advanceTrafficTo(graph, initRes.tickMin, initRes.tickMin + 10, rng);
  assert.strictEqual(stepRes.changed, true);
  assert.strictEqual(stepRes.mode, 'markov_step');

  // Compact snapshot round-trip preserves exact non-clear states
  const snap = exportTrafficSnapshot(graph, stepRes.tickMin);
  assert.ok(Object.values(snap.states).every((s) => s === 'slow' || s === 'congested'), 'Snapshot should omit clear edges');
  const graph2 = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);
  applyTrafficSnapshot(graph2, snap);
  const s1 = getTrafficSummary(graph);
  const s2 = getTrafficSummary(graph2);
  assert.deepStrictEqual(s1, s2, 'Traffic snapshot round-trip mismatch');

  // Large jump (+1d) uses steady-state jump, never iterating 96 ticks
  const jumpRes = advanceTrafficTo(graph, stepRes.tickMin, stepRes.tickMin + 1440, rng);
  assert.strictEqual(jumpRes.mode, 'steady_jump');

  // Worse-state helper
  assert.strictEqual(worseTrafficState('clear', 'slow'), 'slow');
  assert.strictEqual(worseTrafficState('slow', 'congested'), 'congested');

  console.log(`[PASS] testV510LiveTrafficAndMapPolish (peak slow=${peakSum.slow}, congested=${peakSum.congested}, snapKeys=${Object.keys(snap.states).length})`);
}

async function testV520LiveRoutingEtaAndFiveOptions() {
  const dataDir = path.join(ROOT, 'data');
  const roadIndex = JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', 'index.json'), 'utf8'));
  const roadStates = roadIndex.states.map((st) => JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', 'states', `${st}.json`), 'utf8')));
  const restAreaFiles = roadIndex.rest_areas_files.map((rf) => JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', rf), 'utf8')));
  const graph = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);

  // 1. Verify double-multiplication bug is fixed: congested 55 mph -> ~19.25 mph (not ~5.4 mph!)
  const sampleEdge = Array.from(graph.edges.values()).find((e) => Number(e.base_speed_mph || 55) === 55);
  assert.ok(sampleEdge, 'Expected a 55 mph edge');
  sampleEdge.traffic_state = 'congested';
  sampleEdge.speed_multiplier = 0.35;
  const effSpd = graph.getEdgeEffectiveSpeedMph(sampleEdge);
  assert.ok(Math.abs(effSpd - 55 * 0.35) < 0.01, `Expected 19.25 mph (no double-mult), got ${effSpd}`);
  sampleEdge.traffic_state = 'clear';
  sampleEdge.speed_multiplier = 1.0;

  // 2. Verify live remaining ETA & human-readable road status description
  const pathLaSac = graph.findShortestPath('LA', 'SAC', { mode: 'time' });
  const remStart = graph.estimateRemainingMinutes(pathLaSac, 0);
  const remMid = graph.estimateRemainingMinutes(pathLaSac, pathLaSac.distance_miles * 0.5);
  assert.ok(remStart > remMid && remMid > 0, 'Remaining ETA should decrease along route');
  const pos = graph.describeEdgePosition(pathLaSac, pathLaSac.distance_miles * 0.5);
  assert.ok(pos && typeof pos.text === 'string' && pos.text.includes('mph'), `Expected road status text, got ${pos?.text}`);

  // 3. Verify live_travel_minutes_map overrides avg_speed_mph fallback cleanly
  const liveMap = graph.buildLiveTravelMinutesMap(['LA', 'SD', 'SAC']);
  assert.ok(liveMap['LA->SD'] > 0 && liveMap['LA->SAC'] > 0, 'Expected live travel minutes for LA->SD & LA->SAC');
  const liveDriveMin = resolveLegDriveMinutes('LA', 'SD', 120, { avg_speed_mph: 45, live_travel_minutes_map: liveMap });
  assert.strictEqual(liveDriveMin, Math.round(liveMap['LA->SD']), 'Expected live map override');
  const fallbackDriveMin = resolveLegDriveMinutes('LA', 'SD', 120, { avg_speed_mph: 45 });
  assert.strictEqual(fallbackDriveMin, 160, 'Expected 45 mph fallback when live map absent');

  // 4. Verify dispatch option cards include merged/distinct labels up to 5
  const orders = [{
    load_id: 'LD-V520',
    origin_terminal: 'LA',
    destination_terminal: 'SD',
    required_trailer_type: 'Dry Van',
    weight_lbs: 20000,
    volume_cuft: 1000,
    pallet_count: 10,
    revenue_usd: 1500,
    earliest_pickup_min: 0,
    delivery_due_min: 1440
  }];
  const tractors = [{ id: 1, unit_number: 'T-1', category: 'tractor', cab_type: 'Day Cab', current_terminal: 'LA', home_terminal: 'LA', mpg: 6.5, mpg_loaded: 6.5, mpg_empty: 7.5, empty_weight_lbs: 17000, status: 'Available' }];
  const trailers = [{ id: 2, unit_number: 'TR-1', category: 'trailer', trailer_type: 'Dry Van', current_terminal: 'LA', empty_weight_lbs: 14000, max_payload_lbs: 45000, max_volume_cuft: 3400, max_pallets: 26, status: 'Available' }];
  const distanceLookup = (a, b) => a === b ? { distance_miles: 0 } : { distance_miles: 120.8 };
  const plan = evaluateDispatchSequence({
    orders, tractorsInput: tractors, trailersInput: trailers, distanceLookup,
    settings: { avg_speed_mph: 45, live_travel_minutes_map: liveMap }
  });
  assert.ok(Array.isArray(plan.alternative_plans) && plan.alternative_plans.length >= 1 && plan.alternative_plans.length <= 5);
  assert.ok(plan.alternative_plans[0].option_label.includes('Max Profit'));
  const expectedLiveSpd = Math.round((120.8 / (liveMap['LA->SD'] / 60)) * 10) / 10;
  assert.ok(Math.abs(plan.avg_speed_mph_used - expectedLiveSpd) <= 0.5, `Expected Live Avg Speed ~${expectedLiveSpd} mph, got ${plan.avg_speed_mph_used}`);

  console.log(`[PASS] testV520LiveRoutingEtaAndFiveOptions (effSpd=${effSpd.toFixed(2)}, pos="${pos.text}", cards=${plan.alternative_plans.length})`);
}

testV500RoadGraphAndLogisticsTerminals();
testV510LiveTrafficAndMapPolish();
async function testV530RoadworkAndClosures() {
  const dataDir = path.join(ROOT, 'data');
  const roadIndex = JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', 'index.json'), 'utf8'));
  const roadStates = roadIndex.states.map((st) => JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', 'states', `${st}.json`), 'utf8')));
  const restAreaFiles = roadIndex.rest_areas_files.map((rf) => JSON.parse(fs.readFileSync(path.join(dataDir, 'roads', rf), 'utf8')));
  const graph = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);

  let seed = 123;
  const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  // 1. Advance at nighttime (23:00) generates 3-8 lane closures & 0-2 full closures
  const rw = advanceRoadworkTo(graph, null, 23 * 60, [], rng);
  const sum = getRoadworkSummary(rw.events);
  assert.ok(sum.laneClosures >= 3 && sum.laneClosures <= 8, `Expected 3-8 lane closures, got ${sum.laneClosures}`);
  assert.ok(sum.fullClosures >= 0 && sum.fullClosures <= 2, `Expected 0-2 full closures, got ${sum.fullClosures}`);

  // 2. Lane closure speed stacks with live traffic and enforces 10 mph safety floor
  const e = Array.from(graph.edges.values()).find((x) => !x.is_closed);
  e.traffic_state = 'congested';
  e.speed_multiplier = 0.35;
  e.work_zone_multiplier = 0.75;
  e.roadwork_type = 'lane_closure';
  const spd = graph.getEdgeEffectiveSpeedMph(e);
  assert.ok(spd >= 10, `Expected >= 10 mph floor on congested work zone, got ${spd}`);
  const desc = graph.describeEdgePosition({ origin: 'LA', destination: 'SD', distance_miles: e.length_mi, edges: [e] }, 0);
  assert.ok(desc.text.includes('Construction'), `Expected Construction in road status text, got ${desc.text}`);

  // 3. Upstream spillback set detects feeding edges
  const spill = getUpstreamSpillbackSet(graph, rw.events, 2);
  assert.ok(spill instanceof Set && spill.size >= 1, 'Expected upstream spillback edges for active lane closures');

  // 4. 50-mile ahead protection guard covers driving tractor's current & upcoming edges
  const mockActive = [{
    trips: [{ origin_terminal: 'LA', destination_terminal: 'SAC', start_min: 100, arrive_min: 600 }]
  }];
  const protectedIds = collectProtectedEdgeIds(graph, mockActive, 200, 50);
  assert.ok(protectedIds.size >= 2, `Expected >=2 protected edges ahead within 50 mi, got ${protectedIds.size}`);

  // 5. Snapshot round-trip preserves events cleanly
  const snap = exportRoadworkSnapshot(rw.events, rw.tickMin);
  const g2 = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);
  applyRoadworkToGraph(g2, snap.events);
  const closed1 = Array.from(graph.edges.values()).filter((x) => x.is_closed).length;
  const closed2 = Array.from(g2.edges.values()).filter((x) => x.is_closed).length;
  assert.strictEqual(closed1, closed2, 'Roadwork snapshot round-trip mismatch');

  console.log(`[PASS] testV530RoadworkAndClosures (lane=${sum.laneClosures}, full=${sum.fullClosures}, spill=${spill.size}, protected=${protectedIds.size})`);
}

testV520LiveRoutingEtaAndFiveOptions();
testV530RoadworkAndClosures();

import { getSeasonForMonth, RATE_MULTIPLIER_FLOOR } from '../frontend/js/services/seasonService.js';
import { getHolidaysForYear, getActiveHolidayContext } from '../frontend/js/services/holidayService.js';
import { getEffectiveCommodityWeight } from '../frontend/js/services/loadBoardService.js';

function testV600SeasonsHolidaysAndPricing() {
  // 1. Season & monthly multipliers
  const feb = getSeasonForMonth(1);
  const dec = getSeasonForMonth(11);
  assert.strictEqual(feb.id, 'winter');
  assert.strictEqual(feb.monthMultiplier, 0.90);
  assert.strictEqual(dec.id, 'winter');
  assert.strictEqual(dec.monthMultiplier, 1.18);
  assert.strictEqual(getSeasonForMonth(3).id, 'spring');
  assert.strictEqual(getSeasonForMonth(6).id, 'summer');
  assert.strictEqual(getSeasonForMonth(9).id, 'fall');

  // 2. Holiday catalog (20 entries) & deterministic floating dates
  const h0a = getHolidaysForYear(0);
  const h0b = getHolidaysForYear(0);
  const h1 = getHolidaysForYear(1);
  assert.strictEqual(h0a.length, 20, `Expected 20 holidays, got ${h0a.length}`);
  const lny0a = h0a.find((h) => h.id === 'lunar_new_year');
  const lny0b = h0b.find((h) => h.id === 'lunar_new_year');
  const lny1 = h1.find((h) => h.id === 'lunar_new_year');
  assert.strictEqual(lny0a.startDoy, lny0b.startDoy, 'LNY must be deterministic within same yearIdx');
  assert.ok(lny0a.startDoy >= 20 && lny0a.startDoy <= 50, `LNY out of Jan 21 - Feb 20 range: ${lny0a.startDoy}`);
  assert.ok(lny1.startDoy >= 20 && lny1.startDoy <= 50, `Year 2 LNY out of range: ${lny1.startDoy}`);

  const easter0 = h0a.find((h) => h.id === 'easter');
  assert.ok(easter0.startDoy >= 80 && easter0.startDoy <= 114, `Easter out of range: ${easter0.startDoy}`);

  // 3. NTDAW banner active during 2nd full week of Sep
  const ntdaw = h0a.find((h) => h.id === 'ntdaw');
  assert.ok(ntdaw && ntdaw.endDoy - ntdaw.startDoy === 6);
  const ntdawCtx = getActiveHolidayContext(ntdaw.startDoy + 2);
  assert.strictEqual(ntdawCtx.ntdawActive, true);

  // 4. Commodities: load_class_options, strict vs storage seasonal, holiday_only
  const commData = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/commodities.json'), 'utf8'));
  const comms = commData.commodities;
  const bothCount = comms.filter((c) => Array.isArray(c.load_class_options) && c.load_class_options.includes('LTL') && c.load_class_options.includes('FTL')).length;
  assert.ok(bothCount >= 10, `Expected >=10 dual LTL/FTL commodities, got ${bothCount}`);

  const cherries = comms.find((c) => c.id === 'chilled_cherries_ltl');
  const strawberries = comms.find((c) => c.id === 'chilled_strawberries_ltl');
  const xmasTrees = comms.find((c) => c.id === 'christmas_trees_ftl');
  assert.strictEqual(getEffectiveCommodityWeight(cherries, 1, getActiveHolidayContext(10)), 0, 'Cherries must not spawn in Jan');
  assert.ok(getEffectiveCommodityWeight(cherries, 5, getActiveHolidayContext(130)) > 0, 'Cherries must spawn in May');
  assert.ok(getEffectiveCommodityWeight(strawberries, 1, getActiveHolidayContext(10)) > 0, 'Storage strawberries spawn reduced in Jan');
  assert.strictEqual(getEffectiveCommodityWeight(xmasTrees, 6, getActiveHolidayContext(160)), 0, 'Christmas trees must not spawn in June');
  assert.ok(getEffectiveCommodityWeight(xmasTrees, 12, getActiveHolidayContext(345)) > 0, 'Christmas trees must spawn Dec 12');
  assert.strictEqual(getEffectiveCommodityWeight(xmasTrees, 12, getActiveHolidayContext(352)), 0, 'Christmas trees stop after Dec 15');

  // 5. Base rates raised + 0.90x floor
  const defSettings = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/default_settings.json'), 'utf8'));
  assert.strictEqual(defSettings.default_rate_per_lb_mile, 0.000115);
  assert.strictEqual(defSettings.grain_rate_per_lb_mile, 0.000125);
  assert.strictEqual(defSettings.reefer_rate_per_lb_mile, 0.000145);
  assert.strictEqual(defSettings.tanker_rate_per_lb_mile, 0.000155);
  assert.strictEqual(RATE_MULTIPLIER_FLOOR, 0.90);

  // 6. Rate floor enforced in generated offer (Feb worst-case rng = 0)
  const sampleOffer = generateLoadOffer(999, {
    commodities: comms,
    routing: new RoutingService(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/mileage_ca_matrix.json'), 'utf8'))),
    terminals: JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/terminals_ca.json'), 'utf8')),
    settings: defSettings,
    simTimeMin: 35 * 1440, // early Feb
    rng: () => 0.0,
  });
  assert.ok(sampleOffer && sampleOffer.rate_multiplier >= 0.90, `Rate multiplier below 0.90 floor: ${sampleOffer?.rate_multiplier}`);

  console.log(`[PASS] testV600SeasonsHolidaysAndPricing (holidays=${h0a.length}, comms=${comms.length}, dualClass=${bothCount}, lnyDoy=${lny0a.startDoy}, easterDoy=${easter0.startDoy}, sampleMult=${sampleOffer.rate_multiplier})`);
}

testV600SeasonsHolidaysAndPricing();

import { getRegionForCoord, getWeatherForecast, applyWeatherToGraph, getSynopticFrontFactor, CLIMATE_REGIONS } from '../frontend/js/services/weatherService.js';

function testV610WeatherSystemAndPolish() {
  // 1. 16 California microclimate regions (single-source ray-casting polygon resolver)
  assert.strictEqual(CLIMATE_REGIONS.length, 16);
  assert.strictEqual(getRegionForCoord(40.80, -124.16), 'north_coast');     // Eureka
  assert.strictEqual(getRegionForCoord(40.58, -122.39), 'north_interior');  // Redding
  assert.strictEqual(getRegionForCoord(39.32, -120.32), 'sierra_north');    // Donner Pass
  assert.strictEqual(getRegionForCoord(37.77, -122.42), 'bay_area');        // SF
  assert.strictEqual(getRegionForCoord(38.58, -121.49), 'sac_valley');      // SAC
  assert.strictEqual(getRegionForCoord(36.60, -121.89), 'central_coast');   // Monterey
  assert.strictEqual(getRegionForCoord(36.74, -119.77), 'san_joaquin');     // FRS
  assert.strictEqual(getRegionForCoord(37.85, -119.30), 'sierra_south');    // Yosemite / Southern Sierra
  assert.strictEqual(getRegionForCoord(34.05, -118.24), 'socal_coast');     // LA
  assert.strictEqual(getRegionForCoord(34.89, -116.10), 'desert_passes');   // Mojave / Low Desert
  assert.strictEqual(getRegionForCoord(41.55, -122.45), 'shasta_siskiyou'); // Mt. Shasta / Siskiyou
  assert.strictEqual(getRegionForCoord(37.70, -121.75), 'east_bay_altamont'); // Altamont Pass
  assert.strictEqual(getRegionForCoord(37.65, -120.95), 'san_joaquin_north'); // Stockton/Modesto
  assert.strictEqual(getRegionForCoord(34.95, -118.75), 'grapevine_tehachapi'); // Grapevine / Tehachapi
  assert.strictEqual(getRegionForCoord(33.95, -117.42), 'inland_empire');   // Ontario / Riverside
  assert.strictEqual(getRegionForCoord(34.18, -117.08), 'cajon_banning');   // Cajon / Banning Pass
  const synA = getSynopticFrontFactor(10 * 1440, 'north');
  const synB = getSynopticFrontFactor(10 * 1440, 'north');
  assert.deepStrictEqual(synA, synB, 'Synoptic front factor must be deterministic');

  // 2. Deterministic 72-hour forecast in Fahrenheit across all 10 regions
  const f1 = getWeatherForecast(10 * 1440, 3);
  const f2 = getWeatherForecast(10 * 1440, 3);
  assert.strictEqual(f1.length, 16);
  assert.strictEqual(f1[0].days.length, 3);
  assert.deepStrictEqual(f1, f2, 'Forecast must be deterministic for same simTimeMin');
  for (const r of f1) {
    for (const d of r.days) {
      assert.ok(d.lowF <= d.highF, `lowF > highF for ${r.regionId}`);
    }
  }

  // 3. Apply weather onto live roadGraph and verify edge annotations + speed/closure impact
  const roadIndex = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/roads/index.json'), 'utf8'));
  const roadStates = [JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/roads/states/ca.json'), 'utf8'))];
  const restAreaFiles = fs.existsSync(path.join(process.cwd(), 'data/roads/rest_areas/ca.json'))
    ? [JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/roads/rest_areas/ca.json'), 'utf8'))]
    : [];
  const g = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);
  const wxSummary = applyWeatherToGraph(g, 15 * 1440);
  const anyEdge = g.edges.values().next().value;
  assert.ok(anyEdge.weather_region && anyEdge.weather_label && Number.isFinite(anyEdge.weather_temp_f));

  // Verify weather directly slows effective speed & closes roads under severe weather
  const sampleEdge = { ...anyEdge, is_closed: false, weather_closed: false, weather_speed_mult: 1.0, traffic_speed_mult: 1.0 };
  const clearSpd = g.getEdgeEffectiveSpeedMph(sampleEdge);
  const snowSpd = g.getEdgeEffectiveSpeedMph({ ...sampleEdge, weather_speed_mult: 0.60 });
  const closedSpd = g.getEdgeEffectiveSpeedMph({ ...sampleEdge, weather_closed: true, weather_speed_mult: 0.0 });
  assert.ok(snowSpd < clearSpd && snowSpd > 0, `Expected snow speed (${snowSpd}) < clear (${clearSpd})`);
  assert.strictEqual(closedSpd, 0, 'Expected severe weather closure to yield 0 mph');

  // Verify Dijkstra route ETA reacts to weather slowdown
  const clearOverrides = {};
  for (const e of g.edges.values()) {
    clearOverrides[e.id] = { weather_speed_mult: 1.0, weather_closed: false };
  }
  const clearRoute = g.findShortestPath('SF', 'SAC', { mode: 'time', edgeOverrides: clearOverrides });
  const slowOverrides = { ...clearOverrides };
  for (const e of clearRoute.edges) {
    slowOverrides[e.id] = { weather_speed_mult: 0.60, weather_closed: false };
  }
  const slowRoute = g.findShortestPath('SF', 'SAC', { mode: 'time', edgeOverrides: slowOverrides });
  assert.ok(slowRoute.travel_minutes > clearRoute.travel_minutes, `Expected weather slowdown ETA (${slowRoute.travel_minutes}m) > clear (${clearRoute.travel_minutes}m)`);

  // 4. Verify V6.4.1 removed Rate +/-X% delta badges while keeping Holiday/Seasonal tags
  const lbSrc = fs.readFileSync(path.join(process.cwd(), 'frontend/js/services/loadBoardService.js'), 'utf8');
  assert.ok(!lbSrc.includes('Rate +') && !lbSrc.includes('Rate ${'), 'Rate +/-X% badge should be removed in V6.4.1');
  assert.ok(lbSrc.includes('Holiday Surge') && lbSrc.includes('Seasonal'), 'Feature tags should remain');

  console.log(`[PASS] testV610WeatherSystemAndPolish (regions=${CLIMATE_REGIONS.length}, affected=${wxSummary.affectedCount}, weatherClosed=${wxSummary.closedCount}, clearETA=${clearRoute.travel_minutes}m, snowETA=${slowRoute.travel_minutes}m)`);
}

testV610WeatherSystemAndPolish();

import {
  WEATHER_CRASH_MULT,
  getEdgeCrashProbPer15Min,
  applyIncidentsToGraph,
  evaluateDispatchClosures,
} from '../frontend/js/services/incidentService.js';

function testV620IncidentsAndAutoClosureHandling() {
  // 1. Weather crash-risk probabilities scale monotonically (FHWA-calibrated)
  const baseEdge = { id: 'E1', area_type: 'rural', is_closed: false, weather_closed: false, incident_closed: false };
  const pClear = getEdgeCrashProbPer15Min({ ...baseEdge, weather_type: 'clear' }, 12 * 60);
  const pRain = getEdgeCrashProbPer15Min({ ...baseEdge, weather_type: 'light_rain' }, 12 * 60);
  const pSnow = getEdgeCrashProbPer15Min({ ...baseEdge, weather_type: 'snow' }, 12 * 60);
  const pBlizz = getEdgeCrashProbPer15Min({ ...baseEdge, weather_type: 'blizzard' }, 12 * 60);
  assert.ok(pClear < pRain && pRain < pSnow && pSnow < pBlizz, 'Expected weather crash probability to rise with severity');
  assert.strictEqual(WEATHER_CRASH_MULT.clear, 1.0);

  // 2. Apply incident slowdown & severe closure onto live roadGraph
  const roadIndex = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/roads/index.json'), 'utf8'));
  const roadStates = [JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/roads/states/ca.json'), 'utf8'))];
  const restAreaFiles = fs.existsSync(path.join(process.cwd(), 'data/roads/rest_areas/ca.json'))
    ? [JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/roads/rest_areas/ca.json'), 'utf8'))]
    : [];
  const g = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);
  const sampleRoute = g.findShortestPath('LA', 'SAC', { mode: 'time' });
  const targetEdge = sampleRoute.edges[Math.floor(sampleRoute.edges.length / 2)];
  const clearSpd = g.getEdgeEffectiveSpeedMph(targetEdge);

  applyIncidentsToGraph(g, [{ id: 'INC-1', edge_id: targetEdge.id, severity: 'major', end_min: 1000 }]);
  const majorSpd = g.getEdgeEffectiveSpeedMph(targetEdge);
  assert.ok(majorSpd < clearSpd && majorSpd > 0, `Expected major crash speed (${majorSpd}) < clear (${clearSpd})`);

  applyIncidentsToGraph(g, [{ id: 'INC-2', edge_id: targetEdge.id, severity: 'severe', end_min: 1000 }]);
  assert.strictEqual(g.getEdgeEffectiveSpeedMph(targetEdge), 0, 'Expected severe crash closure to yield 0 mph');

  // 3. Automatic closure evaluation: trapped on closed edge + one-time alert deduplication
  const plan = {
    plan_code: 'DISP-TEST',
    trips: [{
      tractor_unit_id: 1,
      tractor_unit_number: 'T-101',
      origin_terminal: 'LA',
      destination_terminal: 'SAC',
      start_min: 0,
      arrive_min: 600,
    }],
  };
  const ev1 = evaluateDispatchClosures(g, [plan], 300, [], [{ id: 1, unit_number: 'T-101' }]);
  const st1 = ev1.statusByTractor.get(1);
  assert.ok(st1 && ['trapped', 'holding', 'detouring'].includes(st1.status), 'Expected closure handling status');
  assert.strictEqual(ev1.newAlerts.length, 1, 'Expected one-time alert on first encounter');

  const ev2 = evaluateDispatchClosures(g, [plan], 305, ev1.updatedAlertKeys, [{ id: 1, unit_number: 'T-101' }]);
  assert.strictEqual(ev2.newAlerts.length, 0, 'Expected no duplicate alert for same closure');

  // Clean up graph state
  applyIncidentsToGraph(g, []);
  console.log(`[PASS] testV620IncidentsAndAutoClosureHandling (clearSpd=${clearSpd.toFixed(1)}, majorSpd=${majorSpd.toFixed(1)}, autoStatus=${st1.status})`);
}

testV620IncidentsAndAutoClosureHandling();

import {
  isShortHaulEligible,
  planHosRestStopsForLeg,
  findNearestLegalRestStop,
  formatRestingLiveLines,
  buildAbsoluteRestStopsForLeg,
  getLiveDriverHosAt,
  HOS_CYCLE_LIMIT_MIN,
} from '../frontend/js/services/hosService.js';
import {
  ensureDriverBoard,
  hireDriverFromBoard,
  assignOtrDriverToTractor,
  unbindOtrDriver,
  findEligibleDriverForTractor,
  buildByDriverPlanRows,
  updateDriverCode,
  syncDriverRestResets,
  createInitialDriverForTractor,
} from '../frontend/js/services/driverService.js';
import { migrateStateIfNeeded } from '../frontend/js/repositories/migrations.js';

function testV700HosAndDriverRoster() {
  const terminals = loadJson('data/terminals_ca.json');
  const roadIndex = loadJson('data/roads/index.json');
  const roadStates = roadIndex.states.map((st) => loadJson(`data/roads/states/${st}.json`));
  const restAreaFiles = roadIndex.rest_areas_files.map((rf) => loadJson(`data/roads/${rf}`));
  const g = new RoadGraphService().loadFromStates(roadIndex, roadStates, restAreaFiles);

  // 1. 150 air-mile short-haul exemption (49 CFR 395.1(e)(1))
  const localLa = createInitialDriverForTractor({ id: 1, cab_type: 'Day Cab', current_terminal: 'LA' }, 1);
  assert.strictEqual(isShortHaulEligible(localLa, 'LA', ['LB', 'LA'], terminals), true, 'LA->LB->LA should qualify for 150 air-mile');
  assert.strictEqual(isShortHaulEligible(localLa, 'LA', ['SF', 'LA'], terminals), false, 'LA->SF->LA exceeds 150 air-miles');

  // 2. Plan HOS rests: 12h drive requires 30m break (at 8h) + 10h reset (at 11h)
  const otrDriver = createInitialDriverForTractor({ id: 2, cab_type: 'Sleeper', current_terminal: 'LA' }, 2);
  const legRes = planHosRestStopsForLeg(otrDriver, 720, 15, {
    isShortHaulExempt: false,
    roadGraph: g,
    terminals,
    fromTerminal: 'LA',
    toTerminal: 'SAC',
  });
  assert.ok(legRes.rests.some((r) => r.reason === '30m Break'), 'Expected 30m Break after 8h');
  assert.ok(legRes.rests.some((r) => r.reason === '10h Off-Duty'), 'Expected 10h Off-Duty after 11h');

  // 3. 70h/8d cycle exhaustion triggers 34h Restart
  otrDriver.hos_cycle_days = [HOS_CYCLE_LIMIT_MIN, 0, 0, 0, 0, 0, 0, 0];
  const cycRes = planHosRestStopsForLeg(otrDriver, 120, 0, { isShortHaulExempt: false });
  assert.strictEqual(cycRes.rests[0]?.reason, '34h Restart', 'Expected 34h Restart when 70h/8d exhausted');

  // 4. Rest stop lookup & Active Dispatches live resting lines
  const restStop = findNearestLegalRestStop(g, terminals, 34.9788, -118.9431, null);
  assert.ok(restStop.text.includes('I-5'), `Expected rest area on I-5, got ${restStop.text}`);
  const rl = formatRestingLiveLines({ reason: '10h Off-Duty', locationText: restStop.text, untilMin: 1200 });
  assert.strictEqual(rl.badge, 'Resting (10h Off-Duty)');
  assert.ok(rl.line2.startsWith('Until '));

  // 5. Driver board 30-min refresh, hiring, slip-seating, OTR 1:1, same-terminal & no-driver enforcement
  const mockState = {
    schema_version: 21,
    settings: { enable_hos: true },
    equipment_units: [
      { id: 10, unit_number: 'T01', category: 'tractor', cab_type: 'Day Cab', current_terminal: 'LA', status: 'Available' },
      { id: 11, unit_number: 'T02', category: 'tractor', cab_type: 'Sleeper', current_terminal: 'LA', status: 'Available' },
    ],
    drivers: [],
  };
  const migrated = migrateStateIfNeeded(mockState, {}, []);
  assert.strictEqual(migrated.schema_version, 22, 'Expected Schema v22');
  assert.strictEqual(migrated.drivers.length, 2, 'Expected auto-seeded drivers for existing tractors');

  const board1 = ensureDriverBoard(migrated, terminals, 0);
  assert.strictEqual(board1.refreshed, true);
  assert.ok(board1.offers.length >= 5 && board1.offers.length <= 8, `Expected 5-8 candidates, got ${board1.offers.length}`);
  assert.strictEqual(board1.offers[0].driver_code, undefined, 'Recruiting offer must not have driver_code');
  assert.ok(board1.offers[0].gender === 'Male' || board1.offers[0].gender === 'Female', 'Expected valid gender on candidate');
  const board2 = ensureDriverBoard(migrated, terminals, 15);
  assert.strictEqual(board2.refreshed, false, 'Should not refresh before 30 min');
  const board3 = ensureDriverBoard(migrated, terminals, 30);
  assert.strictEqual(board3.refreshed, true, 'Should refresh at 30 min');
  assert.ok(board3.offers.length >= 5 && board3.offers.length <= 8, `Expected 5-8 refreshed candidates, got ${board3.offers.length}`);

  const hired = hireDriverFromBoard(migrated, board3.offers[0].board_id, 30);
  assert.ok(hired.driver && migrated.drivers.length === 3);
  assert.ok(/^DRV-\d{2,}$/.test(hired.driver.driver_code), `Expected DRV-XX code, got ${hired.driver.driver_code}`);
  assert.ok(updateDriverCode(migrated, hired.driver.id, 'CA-88').driver?.driver_code === 'CA-88');
  assert.ok(updateDriverCode(migrated, hired.driver.id, '').error, 'Empty driver code must fail');

  // Rest auto-reset (10h Off-Duty and 34h Restart)
  hired.driver.status = 'Resting';
  hired.driver.hos_drive_used_min = 660;
  hired.driver.hos_window_used_min = 840;
  hired.driver.hos_since_break_min = 480;
  hired.driver.hos_rest_reason = '10h Off-Duty';
  hired.driver.hos_rest_until_min = 630;
  assert.strictEqual(syncDriverRestResets(migrated, 600), 0);
  assert.strictEqual(syncDriverRestResets(migrated, 630), 1);
  assert.strictEqual(hired.driver.status, 'Available');
  assert.strictEqual(hired.driver.hos_drive_used_min, 0);

  hired.driver.status = 'Resting';
  hired.driver.hos_cycle_days = [4200, 0, 0, 0, 0, 0, 0, 0];
  hired.driver.hos_rest_reason = '34h Restart';
  hired.driver.hos_rest_until_min = 2670;
  assert.strictEqual(syncDriverRestResets(migrated, 2670), 1);
  assert.strictEqual(hired.driver.hos_cycle_days[0], 0);

  // Unbind OTR driver -> tractor cannot run with no driver!
  const otr = migrated.drivers.find((d) => d.type === 'OTR');
  assert.ok(findEligibleDriverForTractor(migrated, migrated.equipment_units[1], 30));
  assert.ok(unbindOtrDriver(migrated, otr.id).driver);
  assert.strictEqual(findEligibleDriverForTractor(migrated, migrated.equipment_units[1], 30), null, 'Unassigned Sleeper must have no eligible driver');
  assert.ok(assignOtrDriverToTractor(migrated, otr.id, 11).driver);

  // By Driver table rows
  const byDrv = buildByDriverPlanRows([{ tractor_unit_id: 10, tractor_unit_number: 'T01', origin_terminal: 'LA', destination_terminal: 'LB', leg_type: 'Bobtail', drive_min: 45 }], migrated, 30);
  assert.strictEqual(byDrv.length, 1);
  assert.strictEqual(byDrv[0].driverType, 'Local');
  assert.ok(byDrv[0].driverCode, 'Expected driverCode in By Driver rows');

  console.log(`[PASS] testV700HosAndDriverRoster (rests=${legRes.rests.length}, stop="${restStop.text}", drivers=${migrated.drivers.length})`);
}

testV700HosAndDriverRoster();

function testV710InTransitRestStopsAndLiveHos() {
  const g = new RoadGraphService().loadFromStates(
    JSON.parse(fs.readFileSync('data/roads/index.json', 'utf8')),
    [JSON.parse(fs.readFileSync('data/roads/states/ca.json', 'utf8'))],
    [JSON.parse(fs.readFileSync('data/roads/rest_areas/ca_rest_areas.json', 'utf8'))]
  );
  const terminals = JSON.parse(fs.readFileSync('data/terminals_ca.json', 'utf8'));
  const drv = {
    id: 99,
    driver_code: 'DRV-99',
    name: 'Test Driver',
    type: 'OTR',
    status: 'Driving',
    hos_drive_used_min: 480, // 8h already driven -> 3h left before 11h, 0m before 30m break
    hos_window_used_min: 500,
    hos_since_break_min: 480,
    hos_cycle_days: [500, 0, 0, 0, 0, 0, 0, 0],
    hos_rest_until_min: 0,
  };
  const plan = buildAbsoluteRestStopsForLeg(drv, 300, 15, 100, {
    isShortHaulExempt: false,
    simTimeMin: 100,
    roadGraph: g,
    terminals,
    fromTerminal: 'LA',
    toTerminal: 'SAC',
  });
  assert.ok(plan.restStops.length >= 2, `Expected 30m Break + 10h Off-Duty, got ${plan.restStops.length}`);
  assert.strictEqual(plan.restStops[0].reason, '30m Break');
  assert.strictEqual(plan.restStops[1].reason, '10h Off-Duty');
  assert.ok(plan.restStops[1].location_text.includes('I-5') || plan.restStops[1].location_text.length > 0);

  const mockActive = [{
    trips: [{
      driver_id: 99,
      start_min: 100,
      arrive_min: 100 + 300 + plan.extraRestMin,
      end_min: 100 + 300 + plan.extraRestMin + 15,
      hos_rest_stops: plan.restStops,
    }]
  }];

  // During 30m Break at t=100..130
  const duringBreak = getLiveDriverHosAt(drv, mockActive, 110);
  assert.strictEqual(duringBreak.isResting, true);
  assert.strictEqual(duringBreak.liveStatus, 'Resting');
  assert.strictEqual(duringBreak.restReason, '30m Break');
  assert.strictEqual(duringBreak.activeRestRemainingMin, 20);

  // Mid-drive after break (driving chunk starts at 130, 180m until 11h cap -> at t=190, 60m driven)
  const midDrive = getLiveDriverHosAt(drv, mockActive, 190);
  assert.strictEqual(midDrive.isResting, false);
  assert.strictEqual(midDrive.liveStatus, 'Driving');
  assert.strictEqual(midDrive.driveRemMin, 120, `Expected 120m left, got ${midDrive.driveRemMin}`);

  // During 10h Off-Duty (starts at 310, ends at 910)
  const during10h = getLiveDriverHosAt(drv, mockActive, 500);
  assert.strictEqual(during10h.isResting, true);
  assert.strictEqual(during10h.restReason, '10h Off-Duty');
  assert.strictEqual(during10h.activeRestRemainingMin, 410);

  // After 10h Off-Duty completes (t=940 -> 30m into final chunk)
  const after10h = getLiveDriverHosAt(drv, mockActive, 940);
  assert.strictEqual(after10h.isResting, false);
  assert.strictEqual(after10h.driveRemMin, 630, `Expected 630m left after 10h reset + 30m drive, got ${after10h.driveRemMin}`);

  console.log(`[PASS] testV710InTransitRestStopsAndLiveHos (restStops=${plan.restStops.length}, extra=${plan.extraRestMin}m, stop="${plan.restStops[1].location_text}")`);
}

testV710InTransitRestStopsAndLiveHos();

function testV720CorridorWavesAndLtlPricing() {
  const terminals = JSON.parse(fs.readFileSync('data/terminals_ca.json', 'utf8'));
  const matrix = JSON.parse(fs.readFileSync('data/mileage_ca_matrix.json', 'utf8'));
  const routing = new RoutingService(matrix);
  const commodities = JSON.parse(fs.readFileSync('data/commodities.json', 'utf8')).commodities;
  const settings = JSON.parse(fs.readFileSync('data/default_settings.json', 'utf8'));

  const res = syncLoadBoardState(null, { commodities, routing, terminals, settings, simTimeMin: 0 });
  assert.ok(Array.isArray(res.board.active_corridors) && res.board.active_corridors.length === 2, 'Expected 2 active corridor waves');
  const activeCorrDefs = res.board.active_corridors.map((id) => CA_FREIGHT_CORRIDORS.find((c) => c.id === id)).filter(Boolean);
  assert.strictEqual(activeCorrDefs.length, 2);

  let ltlChecked = 0;
  for (const l of res.board.loads) {
    if (l.load_class === 'LTL' && !l.dedicated_only) {
      assert.ok(l.revenue_usd >= LTL_MIN_CHARGE_USD, `LTL revenue ${l.revenue_usd} below min charge ${LTL_MIN_CHARGE_USD}`);
      assert.ok(l.rate_per_lb_mile >= l.base_rate_per_lb_mile * 0.90 * LTL_RATE_MULTIPLIER * 0.99, 'Expected LTL linehaul premium');
      ltlChecked++;
    }
  }
  console.log(`[PASS] testV720CorridorWavesAndLtlPricing (waves=${res.board.active_corridors.join(',')}, loads=${res.board.loads.length}, ltl=${ltlChecked})`);
}
testV720CorridorWavesAndLtlPricing();

async function testV730ReservedWindowsAndTieredLoadBoard() {
  const {
    hasScheduleConflict,
    addReservedWindow,
    removeReservedWindow,
    computePlanWindow,
    SCHEDULE_PRE_DISPATCH_BUFFER_MIN,
  } = await import('../frontend/js/services/scheduleService.js');

  // 1. Verify schedule conflict & turnaround buffer math
  const mockUnit = { id: 1, status: 'Available' };
  addReservedWindow(mockUnit, { plan_code: 'PLN-9001', start_min: 600, end_min: 840, origin_terminal: 'LA', destination_terminal: 'SAC' });
  assert.ok(hasScheduleConflict(mockUnit, 500, 610, SCHEDULE_PRE_DISPATCH_BUFFER_MIN), 'Expected overlap conflict with 15m buffer');
  assert.ok(hasScheduleConflict(mockUnit, 500, 590, SCHEDULE_PRE_DISPATCH_BUFFER_MIN), 'Expected turnaround buffer conflict (590+15>600)');
  assert.strictEqual(hasScheduleConflict(mockUnit, 120, 480, SCHEDULE_PRE_DISPATCH_BUFFER_MIN), null, 'Expected non-conflicting fill-in slot to pass');
  removeReservedWindow(mockUnit, 'PLN-9001');
  assert.strictEqual(hasScheduleConflict(mockUnit, 600, 840, SCHEDULE_PRE_DISPATCH_BUFFER_MIN), null, 'Expected window cleared after removal');

  // 2. Verify computePlanWindow across multi-leg plan
  const win = computePlanWindow({
    trips: [
      { load_start_min: 300, start_min: 330, arrive_min: 480, end_min: 510 },
      { load_start_min: 510, start_min: 540, arrive_min: 660, end_min: 690 },
    ],
  }, 0);
  assert.strictEqual(win.startMin, 300);
  assert.strictEqual(win.endMin, 690);

  // 3. Verify 35-45 Load Board pool + 3-tier pickup horizon buckets
  const terminalsRaw = JSON.parse(fs.readFileSync('data/terminals_ca.json', 'utf8'));
  const terminals = Array.isArray(terminalsRaw) ? terminalsRaw : terminalsRaw.terminals;
  const matrix = JSON.parse(fs.readFileSync('data/mileage_ca_matrix.json', 'utf8'));
  const routing = new RoutingService(matrix);
  const commodities = JSON.parse(fs.readFileSync('data/commodities.json', 'utf8')).commodities;
  const settings = JSON.parse(fs.readFileSync('data/default_settings.json', 'utf8'));

  const res = syncLoadBoardState(null, { commodities, routing, terminals, settings, simTimeMin: 0 });
  assert.ok(res.board.loads.length >= 35 && res.board.loads.length <= 45, `Expected 35-45 loads, got ${res.board.loads.length}`);
  const buckets = { '0-3h': 0, '3-8h': 0, '8-18h': 0 };
  for (const l of res.board.loads) {
    assert.ok(l.pickup_window_bucket in buckets, `Unexpected bucket ${l.pickup_window_bucket}`);
    buckets[l.pickup_window_bucket]++;
  }
  assert.ok(buckets['0-3h'] > 0 && buckets['3-8h'] > 0 && buckets['8-18h'] > 0, `All 3 pickup tiers should be populated: ${JSON.stringify(buckets)}`);
  console.log(`[PASS] testV730ReservedWindowsAndTieredLoadBoard (loads=${res.board.loads.length}, 0-3h=${buckets['0-3h']}, 3-8h=${buckets['3-8h']}, 8-18h=${buckets['8-18h']})`);
}
await testV730ReservedWindowsAndTieredLoadBoard();

async function testV732SimTimePreTripDedupe() {
  const { resolveRequiredPreTripMin, TRAILER_COUPLING_CHECK_MIN } = await import('../frontend/js/services/engine/timing.js');

  const freshTrk = { id: 1 };
  assert.strictEqual(resolveRequiredPreTripMin(freshTrk, { driverId: 10, trailerId: 20, startSimMin: 480, fullPreTripMin: 15 }), 15, 'First run requires full 15m pre-trip');

  const inspectedTrk = {
    id: 1,
    last_pre_trip_sim_min: 480,
    last_pre_trip_abs_day: 0,
    last_pre_trip_driver_id: 10,
    last_pre_trip_trailer_id: 20,
  };
  assert.strictEqual(resolveRequiredPreTripMin(inspectedTrk, { driverId: 10, trailerId: 20, startSimMin: 660, fullPreTripMin: 15 }), 0, 'Same sim day + driver + trailer skips pre-trip');
  assert.strictEqual(resolveRequiredPreTripMin(inspectedTrk, { driverId: 10, trailerId: 21, startSimMin: 660, fullPreTripMin: 15 }), TRAILER_COUPLING_CHECK_MIN, 'Swapped trailer requires 5m coupling check');
  assert.strictEqual(resolveRequiredPreTripMin(inspectedTrk, { driverId: 11, trailerId: 20, startSimMin: 660, fullPreTripMin: 15 }), 15, 'Different driver requires full 15m pre-trip');
  assert.strictEqual(resolveRequiredPreTripMin(inspectedTrk, { driverId: 10, trailerId: 20, startSimMin: 480 + 600, fullPreTripMin: 15 }), 15, '>=10h shift reset requires full 15m pre-trip');
  assert.strictEqual(resolveRequiredPreTripMin(inspectedTrk, { driverId: 10, trailerId: 20, startSimMin: 1450, fullPreTripMin: 15 }), 15, 'Next sim calendar day requires full 15m pre-trip');

  console.log('[PASS] testV732SimTimePreTripDedupe (fresh=15m, same=0m, swapTrailer=5m, newDriver=15m, 10hReset=15m, nextDay=15m)');
}
await testV732SimTimePreTripDedupe();

async function testV734JitAndScheduleFixes() {
  const { applyJitRepositionBackschedule } = await import('../frontend/js/services/engine/timing.js');
  const trips = [
    {
      tractor_unit_id: 1,
      leg_type: 'Empty',
      origin_terminal: 'LA',
      destination_terminal: 'SAC',
      pre_trip_start_min: 0,
      pre_trip_end_min: 15,
      start_min: 15,
      arrive_min: 435,
      end_min: 435,
    },
    {
      tractor_unit_id: 1,
      leg_type: 'Loaded',
      origin_terminal: 'SAC',
      destination_terminal: 'OAK',
      load_start_min: 1000,
      start_min: 1030,
      arrive_min: 1120,
      end_min: 1150,
    },
  ];
  const shifted = applyJitRepositionBackschedule(trips, 30);
  assert.strictEqual(shifted, 1);
  // Empty leg should now arrive at 1000 - 30 = 970 (shift = +535m)
  assert.strictEqual(trips[0].arrive_min, 970);
  assert.strictEqual(trips[0].pre_trip_start_min, 535);
  assert.strictEqual(trips[0].pre_trip_end_min, 550);
  console.log(`[PASS] testV734JitAndScheduleFixes (jitShift=${trips[0].jit_shifted_min}m, newStart=${trips[0].pre_trip_start_min}, arrive=${trips[0].arrive_min})`);
}
await testV734JitAndScheduleFixes();

async function testV740FillInLoadMatching() {
  const { evaluateFillInLoad, FILL_IN_MAX_DEADHEAD_MI, FILL_IN_BUFFER_MIN } = await import('../frontend/js/services/scheduleService.js');
  const { computeLoadMinPhysicalMin } = await import('../frontend/js/services/loadBoardService.js');
  assert.strictEqual(FILL_IN_MAX_DEADHEAD_MI, 100);
  assert.strictEqual(FILL_IN_BUFFER_MIN, 30);

  const matrix = JSON.parse(fs.readFileSync('data/mileage_ca_matrix.json', 'utf8'));
  const routing = new RoutingService(matrix);
  const settings = JSON.parse(fs.readFileSync('data/default_settings.json', 'utf8'));
  const tractor = { id: 1, unit_number: 'T06', current_terminal: 'LA', status: 'Available' };
  const plan = {
    plan_code: 'PLN-0051',
    status: 'Scheduled',
    start_at_min: 1000,
    trips: [{ tractor_unit_id: 1, leg_type: 'Loaded', origin_terminal: 'SAC', destination_terminal: 'LA', load_start_min: 1000, start_min: 1030 }],
  };

  const makeLoad = (dest, dist) => ({
    board_id: `LB-${dest}`,
    origin_terminal: 'LA',
    destination_terminal: dest,
    road_distance_miles: dist,
    earliest_pickup_min: 0,
    required_trailer_type: 'Dry Van',
  });

  const sacRes = evaluateFillInLoad({ load: makeLoad('SAC', 380), tractor, plan, nowSimMin: 0, routing, settings, minPhysFn: computeLoadMinPhysicalMin });
  assert.strictEqual(sacRes.ok, true);
  assert.strictEqual(sacRes.dh_after_miles, 0);
  assert.strictEqual(sacRes.saved_deadhead_miles, 380);

  const stkRes = evaluateFillInLoad({ load: makeLoad('STK', 335), tractor, plan, nowSimMin: 0, routing, settings, minPhysFn: computeLoadMinPhysicalMin });
  assert.strictEqual(stkRes.ok, true);
  assert.strictEqual(stkRes.dh_after_miles, 48);

  const oakRes = evaluateFillInLoad({ load: makeLoad('OAK', 370), tractor, plan, nowSimMin: 0, routing, settings, minPhysFn: computeLoadMinPhysicalMin });
  assert.strictEqual(oakRes.ok, true);
  assert.strictEqual(oakRes.dh_after_miles, 81.1);

  const sfRes = evaluateFillInLoad({ load: makeLoad('SF', 382), tractor, plan, nowSimMin: 0, routing, settings, minPhysFn: computeLoadMinPhysicalMin });
  assert.strictEqual(sfRes.ok, true);
  assert.strictEqual(sfRes.dh_after_miles, 93.3);

  const frsRes = evaluateFillInLoad({ load: makeLoad('FRS', 220), tractor, plan, nowSimMin: 0, routing, settings, minPhysFn: computeLoadMinPhysicalMin });
  assert.strictEqual(frsRes.ok, false);
  assert.strictEqual(frsRes.reason, 'outside_radius');

  // Tight window failing 30m buffer must be rejected
  const tightPlan = { ...plan, start_at_min: 480, trips: [{ ...plan.trips[0], load_start_min: 480 }] };
  const tightRes = evaluateFillInLoad({ load: makeLoad('SAC', 380), tractor, plan: tightPlan, nowSimMin: 0, routing, settings, minPhysFn: computeLoadMinPhysicalMin });
  assert.strictEqual(tightRes.ok, false);
  assert.strictEqual(tightRes.reason, 'insufficient_time');

  console.log(`[PASS] testV740FillInLoadMatching (SAC=0mi, STK=48mi, OAK=81.1mi, SF=93.3mi, FRS=rejected, tight30m=rejected)`);
}
await testV740FillInLoadMatching();

async function testV742GateQueuesConnectorsAndDriverGuard() {
  const { dismissDriver, unbindOtrDriver } = await import('../frontend/js/services/driverService.js');
  const {
    getTerminalGateStatus,
    snapMinToOpenGate,
    advanceTerminalQueuesTo,
    TERMINAL_QUEUE_TICK_MINUTES,
    MAX_QUEUE_STEP_PER_TICK_MIN,
  } = await import('../frontend/js/services/terminalGateService.js');
  const { RoadGraphService } = await import('../frontend/js/services/roadGraphService.js');
  const { annotatePlanWithTiming } = await import('../frontend/js/services/engine/timing.js');
  const { evaluateFillInLoad } = await import('../frontend/js/services/scheduleService.js');

  // 1. Driver dismiss/unbind blocked when reserved_windows is non-empty even if Available
  const mockState = {
    drivers: [{
      id: 1, driver_code: 'DRV-01', name: 'Test Driver', status: 'Available',
      assigned_tractor_id: 10,
      reserved_windows: [{ plan_code: 'PLN-0099', start_min: 600, end_min: 900 }],
    }],
  };
  const dErr = dismissDriver(mockState, 1);
  assert.ok(dErr.error && dErr.error.includes('PLN-0099'), 'Expected dismiss blocked by reserved window');
  const uErr = unbindOtrDriver(mockState, 1);
  assert.ok(uErr.error && uErr.error.includes('PLN-0099'), 'Expected unbind blocked by reserved window');

  // 2. SD is 24/7 inland hub; LB/OAK have dual-shift marine gates
  assert.strictEqual(getTerminalGateStatus('SD', 210).isOpen, true);
  assert.strictEqual(getTerminalGateStatus('SD', 210).hoursLabel, '24/7');
  assert.strictEqual(getTerminalGateStatus('LB', 210).isOpen, false);          // 03:30 closed
  assert.strictEqual(getTerminalGateStatus('LB', 1050).state, 'shift_change'); // 17:30 shift change
  assert.strictEqual(getTerminalGateStatus('LB', 540).isOpen, true);           // 09:00 day gate
  assert.strictEqual(getTerminalGateStatus('OAK', 1200).isOpen, true);         // 20:00 night gate
  assert.strictEqual(snapMinToOpenGate('LB', 210), 420);                       // 03:30 -> 07:00
  assert.strictEqual(snapMinToOpenGate('LB', 1050), 1080);                     // 17:30 -> 18:00

  // 3. 10-min queue inertia prevents abrupt cliff drops
  const prevSnap = { last_tick_min: 540, queues: { LB: 60, OAK: 45, LA: 25, SD: 15, SAC: 15, STK: 15, FRS: 10, SF: 15 } };
  const nextRes = advanceTerminalQueuesTo(prevSnap, 540 + TERMINAL_QUEUE_TICK_MINUTES, () => 0.0);
  assert.strictEqual(nextRes.changed, true);
  assert.ok(Math.abs(nextRes.snapshot.queues.LB - 60) <= MAX_QUEUE_STEP_PER_TICK_MIN, 'LB step exceeded max inertia');

  // 4. RoadGraph end_connector interpolation & queue-coupled speed label
  const rg = new RoadGraphService().loadFromStates(
    { states: ['CA'] },
    [{
      nodes: [
        { id: 'N1', lat: 34.0, lng: -118.0 },
        { id: 'N2', lat: 34.5, lng: -118.0 },
      ],
      edges: [
        { id: 'E1', from: 'N1', to: 'N2', length_mi: 40, base_speed_mph: 55, highway: 'I-5', direction: 'NB', coords: [[34.0, -118.0], [34.5, -118.0]] },
      ],
      terminal_connectors: [
        { terminal_code: 'LA', entry_node: 'N1', distance_mi: 2, base_speed_mph: 30, label: 'Telegraph Rd', coords: [[33.99, -118.0], [34.0, -118.0]] },
        { terminal_code: 'SAC', entry_node: 'N2', distance_mi: 2, base_speed_mph: 30, label: 'Harbor Blvd', coords: [[34.5, -118.0], [34.51, -118.0]] },
      ],
    }],
    []
  );
  const path = rg.findShortestPath('LA', 'SAC');
  const startPos = rg.describeEdgePosition(path, 1.0);
  assert.ok(startPos.text.includes('Local Access (Exiting LA)'), `Unexpected start label: ${startPos.text}`);
  const endPosCong = rg.describeEdgePosition(path, 43.0, null, 35);
  assert.ok(endPosCong.edge_id === 'CONN_END_SAC', `Expected CONN_END_SAC, got ${endPosCong.edge_id}`);
  assert.ok(endPosCong.text.includes('Approaching Terminal (SAC)') && endPosCong.speed_mph === 15, `Unexpected end pos: ${JSON.stringify(endPosCong)}`);

  // 5. Timing integration: locked origin_gate_queue_min & dest_gate_queue_min are added to load_min/unload_min
  const plan = {
    trips: [{
      tractor_unit_id: 1, trailer_unit_id: 2, leg_type: 'Loaded',
      origin_terminal: 'LA', destination_terminal: 'SAC', distance_miles: 40,
      order_ids: ['O1'], pickup_ids: ['O1'],
      origin_gate_queue_min: 12, dest_gate_queue_min: 18,
    }],
  };
  const ordersArr = [{ load_id: 'O1', pallet_count: 5, origin_terminal: 'LA', destination_terminal: 'SAC' }];
  annotatePlanWithTiming(plan, ordersArr, [{ id: 1, cab_type: 'Sleeper', current_terminal: 'LA' }], { base_dock_minutes: 15, minutes_per_pallet: 2, terminal_queues: { LA: 99, SAC: 99 } });
  assert.strictEqual(plan.trips[0].origin_gate_queue_min, 12);
  assert.strictEqual(plan.trips[0].dest_gate_queue_min, 18);
  assert.strictEqual(plan.trips[0].load_min, 12 + 15 + 10);
  assert.strictEqual(plan.trips[0].unload_min, 18 + 15 + 10);

  // 6. scheduleService evaluateFillInLoad passes avg_speed_mph (not default_avg_speed_mph)
  let capturedSpeed = null;
  evaluateFillInLoad({
    load: { origin_terminal: 'LA', destination_terminal: 'SAC', road_distance_miles: 380 },
    tractor: { current_terminal: 'LA' },
    plan: { start_at_min: 1000, trips: [{ leg_type: 'Loaded', origin_terminal: 'SAC', load_start_min: 1000 }] },
    routing: { getDistance: () => ({ distance_miles: 0 }) },
    settings: { avg_speed_mph: 65 },
    minPhysFn: (_l, s) => { capturedSpeed = s.avg_speed_mph; return 60; },
  });
  assert.strictEqual(capturedSpeed, 45, `Expected avg_speed_mph override 45, got ${capturedSpeed}`);

  console.log('[PASS] testV742GateQueuesConnectorsAndDriverGuard (guard=OK, SD=24/7, LB/OAK=dual-shift, inertia=OK, endConn=OK, snapshot=OK, avgSpd=45)');
}
await testV742GateQueuesConnectorsAndDriverGuard();

async function testV743FmcsaRealismUpgrades() {
  const {
    rollDriverCycleDays,
    getDriverHosSnapshot,
    buildAbsoluteRestStopsForLeg,
    routeHasAdverseConditions,
    HOS_BREAK_AFTER_MIN,
    HOS_MAX_DRIVE_MIN,
    HOS_ADVERSE_EXTRA_MIN,
  } = await import('../frontend/js/services/hosService.js');
  const { RoadGraphService } = await import('../frontend/js/services/roadGraphService.js');

  // 1. 8-day rolling cycle recap drops days > 7 days old at midnight
  const drv = {
    hos_drive_used_min: 0,
    hos_window_used_min: 0,
    hos_since_break_min: 0,
    hos_cycle_days: [600, 600, 600, 600, 600, 600, 600, 0], // 70h used across 7 days
    hos_last_cycle_day: 7,
  };
  const snapDay8 = getDriverHosSnapshot(drv, 9 * 1440); // advance 2 days
  assert.strictEqual(snapDay8.cycleUsedMin, 3600, `Expected 3600m after rolling 2 days off, got ${snapDay8.cycleUsedMin}`);
  const rolled = rollDriverCycleDays(drv, 9 * 1440);
  assert.strictEqual(rolled, 2);
  assert.strictEqual(drv.hos_cycle_days[0], 0);
  assert.strictEqual(drv.hos_cycle_days[2], 600);
  assert.strictEqual(drv.hos_cycle_days[7], 600);

  // 2. Any >= 30m consecutive non-driving resets 30m break clock (49 CFR § 395.3(a)(3)(ii))
  const breakDrv = {
    hos_drive_used_min: 480,
    hos_window_used_min: 480,
    hos_since_break_min: 480, // due for 30m break
    hos_cycle_days: [480, 0, 0, 0, 0, 0, 0, 0],
    hos_last_cycle_day: 0,
  };
  const afterDockRes = buildAbsoluteRestStopsForLeg(breakDrv, 120, 45, 525, { simTimeMin: 525 });
  assert.strictEqual(afterDockRes.restStops.length, 0, '45m loading should satisfy 30m break requirement');
  assert.strictEqual(afterDockRes.endHos.hos_since_break_min, 120);

  // 3. Post-drive on-duty (unload + gate queue + post-trip) consumes 14h window & 70h cycle and resets break if >= 30m
  const postRes = buildAbsoluteRestStopsForLeg(
    { hos_drive_used_min: 0, hos_window_used_min: 0, hos_since_break_min: 0, hos_cycle_days: [0,0,0,0,0,0,0,0], hos_last_cycle_day: 0 },
    300, 15, 15, { simTimeMin: 15, onDutyAfterDriveMin: 50 }
  );
  assert.strictEqual(postRes.endHos.hos_window_used_min, 365);
  assert.strictEqual(postRes.endHos.hos_cycle_days[0], 365);
  assert.strictEqual(postRes.endHos.hos_since_break_min, 0, '50m post-drive non-driving should reset break clock');

  // 4. Adverse Driving Conditions (+2h drive / +2h window, 49 CFR § 395.1(b)(1))
  const advRes = buildAbsoluteRestStopsForLeg(
    { hos_drive_used_min: 0, hos_window_used_min: 0, hos_since_break_min: 0, hos_cycle_days: [0,0,0,0,0,0,0,0], hos_last_cycle_day: 0 },
    HOS_MAX_DRIVE_MIN + 60, 0, 0, { simTimeMin: 0, adverseDriving: true }
  );
  assert.strictEqual(advRes.adverseDrivingUsed, true);
  assert.strictEqual(advRes.restStops.filter((r) => r.reason === '10h Off-Duty').length, 0, 'Adverse +2h avoids 10h reset at 12h drive');
  assert.strictEqual(advRes.restStops.filter((r) => r.reason === '30m Break').length, 1, '30m break still strictly required after 8h');

  // 5. routeHasAdverseConditions detects severe weather speed drop
  const advRg = new RoadGraphService().loadFromStates(
    { states: ['CA'] },
    [{
      nodes: [{ id: 'A', lat: 34, lng: -118 }, { id: 'B', lat: 35, lng: -119 }],
      edges: [{ id: 'E1', from: 'A', to: 'B', length_mi: 60, base_speed_mph: 55, highway: 'I-5', direction: 'NB', weather_speed_mult: 0.72, coords: [[34,-118],[35,-119]] }],
      terminal_connectors: [],
    }],
    []
  );
  assert.strictEqual(routeHasAdverseConditions({ edges: [{ id: 'E1' }] }, advRg), true);

  // 6. Rest stop near destination terminal snaps to Terminal <dest>
  const termRes = buildAbsoluteRestStopsForLeg(
    { hos_drive_used_min: 650, hos_window_used_min: 650, hos_since_break_min: 0, hos_cycle_days: [650,0,0,0,0,0,0,0], hos_last_cycle_day: 0 },
    25, 0, 650, { simTimeMin: 650, fromTerminal: 'LA', toTerminal: 'SAC', roadGraph: advRg, terminals: [{ code: 'LA', lat: 34, lng: -118 }, { code: 'SAC', lat: 38.5, lng: -121.5 }] }
  );
  assert.ok(termRes.restStops.some((r) => r.location_text === 'Terminal SAC'), `Expected Terminal SAC near destination, got ${JSON.stringify(termRes.restStops)}`);

  console.log(`[PASS] testV743FmcsaRealismUpgrades (8dRecap=OK, 30mNonDrive=OK, odAfter=OK, adverse+2h=${HOS_ADVERSE_EXTRA_MIN}m, nearDest=Terminal)`);
}
await testV743FmcsaRealismUpgrades();

async function testV744DelayShiftAndFourPointWindows() {
  const { getTractorLiveState, getOrderLiveState } = await import('../frontend/js/services/clockService.js');
  const { generateLoadOffer } = await import('../frontend/js/services/loadBoardService.js');

  // 1. Order live status distinguishes active 'Waiting for Pickup' vs unstarted 'Scheduled'
  const activePlan = {
    status: 'In Progress',
    trips: [{
      tractor_unit_id: 7, origin_terminal: 'FRS', destination_terminal: 'OAK',
      load_start_min: 1000, start_min: 1060, arrive_min: 1200, end_min: 1260,
      post_trip_start_min: 1260, post_trip_end_min: 1275,
    }],
  };
  const ordSched = { legs: [{ origin_terminal: 'FRS', destination_terminal: 'OAK', load_start_min: 1000, start_min: 1060, arrive_min: 1200, end_min: 1260 }], delivery_min: 1260 };
  const oLiveActive = getOrderLiveState(activePlan, ordSched, 900);
  assert.strictEqual(oLiveActive.phase, 'Waiting for Pickup', `Expected Waiting for Pickup, got ${oLiveActive.phase}`);
  const oLiveSched = getOrderLiveState({ ...activePlan, status: 'Scheduled' }, ordSched, 900);
  assert.strictEqual(oLiveSched.phase, 'Scheduled', `Expected Scheduled, got ${oLiveSched.phase}`);

  // Tractor must NOT report Done when post_trip_end_min is properly shifted past nowSim
  const tLive = getTractorLiveState(activePlan, 7, 900);
  assert.notStrictEqual(tLive.phase, 'Done', 'Tractor must not report Done before delayed trip completes');

  // 2. Load Board generates valid 4-point pickup & delivery windows with Appt/FCFS classification
  const mockRouting = { getDistance: () => ({ distance_miles: 185 }) };
  const mockTerms = [{ code: 'FRS' }, { code: 'OAK' }, { code: 'LA' }, { code: 'SAC' }];
  const reeferOffer = generateLoadOffer(1, {
    commodities: [{ id: 'c1', name: 'Oranges', trailer_type: 'Reefer', origin_terminals: ['FRS'], dest_terminals: ['OAK'], pallet_range: [20, 22], weight_per_pallet_lbs: [1200, 1400], cuft_per_pallet: [80, 90], load_class_options: ['FTL'] }],
    routing: mockRouting, terminals: mockTerms, settings: {}, simTimeMin: 600, rng: () => 0.5,
  });
  assert.strictEqual(reeferOffer.appointment_type, 'Appt');
  assert.ok(reeferOffer.pickup_window_end_min > reeferOffer.earliest_pickup_min);
  assert.ok(reeferOffer.delivery_due_min > reeferOffer.delivery_earliest_min);

  const dryInlandOffer = generateLoadOffer(2, {
    commodities: [{ id: 'c2', name: 'Paper', trailer_type: 'Dry Van', origin_terminals: ['LA'], dest_terminals: ['SAC'], pallet_range: [10, 12], weight_per_pallet_lbs: [900, 1100], cuft_per_pallet: [80, 90], load_class_options: ['LTL'] }],
    routing: mockRouting, terminals: mockTerms, settings: {}, simTimeMin: 600, rng: () => 0.5,
  });
  assert.strictEqual(dryInlandOffer.appointment_type, 'FCFS');
  assert.ok(dryInlandOffer.pickup_window_end_min >= dryInlandOffer.earliest_pickup_min + 120);
  assert.ok(dryInlandOffer.delivery_due_min >= dryInlandOffer.delivery_earliest_min + 120);

  console.log('[PASS] testV744DelayShiftAndFourPointWindows (WaitingForPickup=OK, Appt/FCFS=OK, 4-point windows=OK)');
}
await testV744DelayShiftAndFourPointWindows();

async function testV745PredictiveEtaHosDeadlinesAndMissedPickup() {
  const { getPredictedSpeedMultiplier } = await import('../frontend/js/services/trafficService.js');
  const { RoadGraphService } = await import('../frontend/js/services/roadGraphService.js');
  const { computeLoadMinPhysicalMin } = await import('../frontend/js/services/loadBoardService.js');

  // 1. Predictive diurnal multiplier differentiates night free-flow vs weekday PM peak
  const urbanEdge = { id: 'E_LA', area_type: 'urban', base_speed_mph: 55, coords: [[34.0, -118.2], [34.05, -118.25]] };
  const nightMult = getPredictedSpeedMultiplier(urbanEdge, 2 * 60);    // 02:00 Mon
  const pmPeakMult = getPredictedSpeedMultiplier(urbanEdge, 17 * 60);  // 17:00 Mon
  assert.ok(nightMult > pmPeakMult, `Expected night mult (${nightMult}) > PM peak mult (${pmPeakMult})`);

  // 2. RoadGraphService.estimatePathMinutesPredictive blends live near-term + predicted far-term
  const rg = new RoadGraphService().loadFromStates(
    { states: ['CA'] },
    [{
      nodes: [{ id: 'A', lat: 34.0, lng: -118.2 }, { id: 'B', lat: 35.0, lng: -118.2 }, { id: 'C', lat: 36.0, lng: -118.2 }],
      edges: [
        { id: 'E1', from: 'A', to: 'B', area_type: 'urban', length_mi: 55, base_speed_mph: 55, traffic_state: 'clear', speed_multiplier: 1.0, highway: 'I-5', direction: 'NB', coords: [[34.0,-118.2],[35.0,-118.2]] },
        { id: 'E2', from: 'B', to: 'C', area_type: 'urban', length_mi: 110, base_speed_mph: 55, traffic_state: 'clear', speed_multiplier: 1.0, highway: 'I-5', direction: 'NB', coords: [[35.0,-118.2],[36.0,-118.2]] },
      ],
      terminal_connectors: [],
    }],
    []
  );
  const path = rg.findShortestPath('A', 'C');
  const predMinNight = rg.estimatePathMinutesPredictive(path, 2 * 60, 2 * 60);
  const predMinPeak = rg.estimatePathMinutesPredictive(path, 16 * 60, 16 * 60);
  assert.ok(predMinPeak > predMinNight, `Expected PM peak predictive ETA (${predMinPeak}m) > night (${predMinNight}m)`);

  // 3. Load Board computeLoadMinPhysicalMin includes 30m break (>8h drive) & 10h reset (>11h drive) + gate queue
  const shortMin = computeLoadMinPhysicalMin({ road_distance_miles: 120, pallet_count: 10, origin_terminal: 'LA', destination_terminal: 'SD' }, { avg_speed_mph: 45 });
  const longMin = computeLoadMinPhysicalMin({ road_distance_miles: 520, pallet_count: 10, origin_terminal: 'LB', destination_terminal: 'OAK' }, { avg_speed_mph: 45 });
  assert.ok(longMin > shortMin + 600, `Expected long-haul min physical (${longMin}m) to include 10h rest + 30m break + port queues over short-haul (${shortMin}m)`);

  console.log(`[PASS] testV745PredictiveEtaHosDeadlinesAndMissedPickup (night=${predMinNight}m < peak=${predMinPeak}m, short=${shortMin}m, longWithHOS=${longMin}m)`);
}
await testV745PredictiveEtaHosDeadlinesAndMissedPickup();
