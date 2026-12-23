import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoutingService } from '../frontend/js/services/routingService.js';
import {
  calculateTripCost,
  canLoadOrder,
  allocateOrders,
  effectiveMaxPayloadLbs,
  evaluateDispatchSequence
} from '../frontend/js/services/engineService.js';
import { StoreRepository } from '../frontend/js/repositories/storeRepo.js';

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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
  });
  assert.equal(plan50k.allocations[0].trailer_unit_number, 'UTIL-1');

  // 51,000 lbs exceeds 80,000 lb federal GCWR for BOTH trailers
  const ord51k = { ...ord50k, load_id: 'LD-51K', weight_lbs: 51000 };
  assert.throws(() => evaluateDispatchSequence({
    orders: [ord51k], tractorsInput: [cascadia], trailersInput: [wabash, utility],
    distanceLookup: (a, b) => routing.getDistance(a, b), settings: defaultSettings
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
    origin_terminal: 'LA', destination_terminal: 'SF', weight_lbs: 30000, volume_cuft: 1800,
    pallet_count: 14, road_distance_miles: 383.5, rate_per_lb_mile: 0.00010, revenue_usd: 1150.50
  });
  const plan = evaluateDispatchSequence({
    orders: [ord],
    tractorsInput: repo.state.equipment_units.filter((u) => u.category === 'tractor'),
    trailersInput: repo.state.equipment_units.filter((u) => u.category === 'trailer'),
    distanceLookup: (a, b) => routing.getDistance(a, b),
    settings: repo.state.settings
  });
  const saved = repo.recordCompletedDispatch(plan);
  assert.equal(repo.state.equipment_units.find((u) => u.category === 'tractor').current_terminal, 'SF');
  assert.equal(repo.state.equipment_units.find((u) => u.category === 'trailer').current_terminal, 'SF');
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
console.log('All JS integration tests passed.');
