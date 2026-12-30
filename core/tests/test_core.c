#include <stdio.h>
#include <math.h>
#include <assert.h>
#include "trucking_core.h"
#include <string.h>

/* Terminal indices: 0=LA, 1=SF, 2=SD, 3=SAC, 4=FRS */
static const double CA_DIST[25] = {
    /* LA */  0.0,   383.5, 120.8, 380.0, 220.2,
    /* SF */  383.5, 0.0,   504.1, 93.3,  184.2,
    /* SD */  120.8, 504.1, 0.0,   505.0, 339.9,
    /* SAC */ 380.0, 93.3,  505.0, 0.0,   169.6,
    /* FRS */ 220.2, 184.2, 339.9, 169.6, 0.0
};

static void test_cost_calculation(void) {
    ts_trip_cost_input_t in = {
        .weight_lbs = 40000.0,
        .loaded_miles = 383.5,
        .empty_miles = 0.0,
        .rate_per_lb_mile = 0.00010,
        .driver_cpm = 0.65,
        .diesel_price = 3.80,
        .tractor_mpg = 5.9
    };
    ts_trip_cost_result_t out;
    assert(ts_calculate_trip_cost(&in, &out) == 0);
    assert(fabs(out.revenue_usd - 1534.0) < 0.01);
    assert(fabs(out.driver_cost_usd - (383.5 * 0.65)) < 0.01);
    assert(fabs(out.fuel_cost_usd - (383.5 / 5.9 * 3.80)) < 0.01);
    printf("[PASS] test_cost_calculation (profit=$%.2f)\n", out.estimated_profit_usd);
}

static void test_allocation_constraints_and_gcwr(void) {
    ts_tractor_t cascadia = {
        .id = 1, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE,
        .mpg = 5.9, .curb_weight_lbs = 16800.0, .gcwr_lbs = 80000.0
    };
    ts_trailer_t utility = {
        .id = 10, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN,
        .empty_weight_lbs = 12380.0, .max_payload_lbs = 52620.0, .max_volume_cuft = 4066.0, .max_pallets = 26
    };
    ts_trailer_t wabash = {
        .id = 11, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN,
        .empty_weight_lbs = 13600.0, .max_payload_lbs = 54400.0, .max_volume_cuft = 4050.0, .max_pallets = 26
    };
    ts_order_t ord_50k = { .id = 1, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 50000, .volume_cuft = 2000, .pallets = 16, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_51k = { .id = 2, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 51000, .volume_cuft = 2000, .pallets = 16, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_overvol = { .id = 3, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 10000, .volume_cuft = 4500, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_overplt = { .id = 4, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 10000, .volume_cuft = 1000, .pallets = 27, .required_type = TS_TRAILER_DRY_VAN };

    assert(fabs(ts_effective_max_payload_lbs(&utility, &cascadia) - 50820.0) < 0.01);
    assert(fabs(ts_effective_max_payload_lbs(&wabash, &cascadia) - 49600.0) < 0.01);
    assert(ts_can_load_order_with_tractor(&cascadia, &utility, &ord_50k) == 1);
    assert(ts_can_load_order_with_tractor(&cascadia, &wabash, &ord_50k) == 0);
    assert(ts_can_load_order_with_tractor(&cascadia, &utility, &ord_51k) == 0);
    assert(ts_can_load_order_with_tractor(&cascadia, &utility, &ord_overvol) == 0);
    assert(ts_can_load_order_with_tractor(&cascadia, &utility, &ord_overplt) == 0);
    printf("[PASS] test_allocation_constraints_and_gcwr\n");
}

static void test_dispatch_gcwr_selects_lighter_trailer(void) {
    /* 50,000 lbs load: Wabash (max 49,600 legal) rejected, Utility (max 50,820 legal) selected! */
    ts_order_t orders[1] = {
        { .id = 1, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 50000, .volume_cuft = 2000, .pallets = 16, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[2] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 13600, .max_payload_lbs = 54400, .max_volume_cuft = 4050, .max_pallets = 26 },
        { .id = 202, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch(orders, 1, tractors, 1, trailers, 2, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) == 0);
    assert(res.allocations[0].trailer_id == 202);
    assert(res.status == TS_SOLVER_OPTIMAL);

    /* 51,000 lbs load must be rejected on both trailers under 80,000 lb GCWR */
    orders[0].weight_lbs = 51000;
    assert(ts_run_dispatch(orders, 1, tractors, 1, trailers, 2, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) != 0);
    printf("[PASS] test_dispatch_gcwr_selects_lighter_trailer\n");
}

static void test_dispatch_consolidation_and_multistop(void) {
    /* Same origin LA -> SF (18k) + LA -> SAC (15k) consolidated into 1 trailer multi-stop */
    ts_order_t orders[2] = {
        { .id = 1, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 18000, .volume_cuft = 1200, .pallets = 8, .required_type = TS_TRAILER_DRY_VAN },
        { .id = 2, .origin_terminal = 0, .dest_terminal = 3, .weight_lbs = 15000, .volume_cuft = 1100, .pallets = 8, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[1] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch(orders, 2, tractors, 1, trailers, 1, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) == 0);
    assert(res.allocation_count == 2);
    assert(res.trip_count == 2);
    assert(res.trips[0].leg_type == TS_LEG_LOADED);
    assert(res.trips[1].leg_type == TS_LEG_LOADED);
    assert(res.status == TS_SOLVER_BEST_FOUND);
    printf("[PASS] test_dispatch_consolidation_and_multistop (profit=$%.2f)\n", res.total_profit);
}

static void test_explicit_bobtail_and_empty_reposition(void) {
    /* Tractor at SD, Trailer at LA, Order FRS -> SF => Bobtail SD->LA, Empty LA->FRS, Loaded FRS->SF */
    ts_order_t orders[1] = {
        { .id = 1, .origin_terminal = 4, .dest_terminal = 1, .weight_lbs = 20000, .volume_cuft = 1200, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 2, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[1] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch(orders, 1, tractors, 1, trailers, 1, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) == 0);
    assert(res.trip_count == 3);
    assert(res.trips[0].leg_type == TS_LEG_BOBTAIL);
    assert(res.trips[1].leg_type == TS_LEG_EMPTY);
    assert(res.trips[2].leg_type == TS_LEG_LOADED);
    printf("[PASS] test_explicit_bobtail_and_empty_reposition\n");
}

static void test_pdp_en_route_pickup(void) {
    /* LA->SF (20k) + FRS->SF (12k): PDP picks up at FRS on the way */
    ts_order_t orders[2] = {
        { .id = 1, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 20000, .volume_cuft = 1500, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN },
        { .id = 2, .origin_terminal = 4, .dest_terminal = 1, .weight_lbs = 12000, .volume_cuft = 1400, .pallets = 7, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[1] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch(orders, 2, tractors, 1, trailers, 1, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) == 0);
    assert(res.trip_count == 2);
    assert(res.trips[0].origin_terminal == 0 && res.trips[0].dest_terminal == 4);
    assert(res.trips[1].origin_terminal == 4 && res.trips[1].dest_terminal == 1);
    assert(fabs(res.trips[1].weight_lbs - 32000.0) < 0.01);
    printf("[PASS] test_pdp_en_route_pickup (profit=$%.2f)\n", res.total_profit);
}

static void test_pdp_drop_then_pickup(void) {
    /* LA->FRS (35k) + FRS->SF (35k): unloads at FRS before reloading */
    ts_order_t orders[2] = {
        { .id = 1, .origin_terminal = 0, .dest_terminal = 4, .weight_lbs = 35000, .volume_cuft = 2800, .pallets = 18, .required_type = TS_TRAILER_DRY_VAN },
        { .id = 2, .origin_terminal = 4, .dest_terminal = 1, .weight_lbs = 35000, .volume_cuft = 2800, .pallets = 18, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[1] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch(orders, 2, tractors, 1, trailers, 1, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) == 0);
    assert(res.trip_count == 2);
    assert(res.trips[0].origin_terminal == 0 && res.trips[0].dest_terminal == 4);
    assert(res.trips[1].origin_terminal == 4 && res.trips[1].dest_terminal == 1);
    assert(fabs(res.trips[1].weight_lbs - 35000.0) < 0.01);
    printf("[PASS] test_pdp_drop_then_pickup\n");
}

static void test_joint_tractor_trailer_selection(void) {
    /* Tractor at SD, D-CLOSE at LA, D-FAR at SD, Order FRS->SF => picks D-FAR (339.9 < 341.0) */
    ts_order_t orders[1] = {
        { .id = 1, .origin_terminal = 4, .dest_terminal = 1, .weight_lbs = 20000, .volume_cuft = 1200, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 2, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[2] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 },
        { .id = 202, .terminal_id = 2, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch(orders, 1, tractors, 1, trailers, 2, CA_DIST, 5, 0.00010, 0.65, 3.80, 50, &res) == 0);
    assert(res.allocations[0].trailer_id == 202);
    assert(res.trip_count == 2);
    assert(res.trips[0].leg_type == TS_LEG_EMPTY);
    printf("[PASS] test_joint_tractor_trailer_selection\n");
}

static void test_v2_timing_45mph_and_late_fallback(void) {
    /* LA(0) -> SF(1) = 383.5 mi at 45 mph = round(383.5 / 45 * 60) = 511 min (8h 31m) */
    ts_order_t order_ontime = {
        .id = 1, .origin_terminal = 0, .dest_terminal = 1,
        .weight_lbs = 20000, .volume_cuft = 1000, .pallets = 8,
        .required_type = TS_TRAILER_DRY_VAN, .due_in_hours = 9.0
    };
    ts_tractor_t tractor = {
        .id = 101, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .cab_type = TS_CAB_SLEEPER,
        .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000
    };
    ts_trailer_t trailer = {
        .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN,
        .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch_timed(&order_ontime, 1, &tractor, 1, &trailer, 1, CA_DIST, 5, 0.00010, 0.65, 3.80, 45.0, 0, 50, &res) == 0);
    assert(res.trip_count == 1);
    assert(res.trips[0].drive_min == 511);
    assert(res.trips[0].start_min == 0);
    assert(res.trips[0].end_min == 511);
    assert(res.late_order_count == 0);
    assert(res.all_on_time == 1);
    assert(res.order_schedules[0].slack_min == 540 - 511);
    assert(res.status == TS_SOLVER_OPTIMAL);

    /* Tight deadline (6.0h = 360 min) -> Late fallback with exact late_min = 151 */
    ts_order_t order_late = order_ontime;
    order_late.due_in_hours = 6.0;
    assert(ts_run_dispatch_timed(&order_late, 1, &tractor, 1, &trailer, 1, CA_DIST, 5, 0.00010, 0.65, 3.80, 45.0, 0, 50, &res) == 0);
    assert(res.status == TS_SOLVER_BEST_FOUND_LATE);
    assert(res.late_order_count == 1);
    assert(res.total_late_min == 151);
    assert(res.all_on_time == 0);
    assert(res.order_schedules[0].on_time == 0);
    assert(res.order_schedules[0].slack_min == -151);
    printf("[PASS] test_v2_timing_45mph_and_late_fallback\n");
}

static void test_v201_parallel_time_aware_uses_idle_tractor(void) {
    /* Exact screenshot scenario: SF(1), SD(2), LA(0), FRS(4) */
    ts_order_t orders[3] = {
        { .id = 49, .origin_terminal = 1, .dest_terminal = 2, .weight_lbs = 20000, .volume_cuft = 1000, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN, .due_in_hours = 8.0 },
        { .id = 47, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 20000, .volume_cuft = 1000, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN, .due_in_hours = 24.0 },
        { .id = 48, .origin_terminal = 0, .dest_terminal = 4, .weight_lbs = 20000, .volume_cuft = 1000, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN, .due_in_hours = 15.0 }
    };
    ts_tractor_t tractors[2] = {
        { .id = 1, .terminal_id = 1, .status = TS_EQUIP_AVAILABLE, .cab_type = TS_CAB_SLEEPER, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 },
        { .id = 4, .terminal_id = 1, .status = TS_EQUIP_AVAILABLE, .cab_type = TS_CAB_SLEEPER, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 }
    };
    ts_trailer_t trailers[3] = {
        { .id = 3, .terminal_id = 2, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 },
        { .id = 2, .terminal_id = 1, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 },
        { .id = 5, .terminal_id = 1, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 13600, .max_payload_lbs = 54400, .max_volume_cuft = 4050, .max_pallets = 26 }
    };
    ts_dispatch_result_t res;
    assert(ts_run_dispatch_timed(orders, 3, tractors, 2, trailers, 3, CA_DIST, 5, 0.00010, 0.65, 3.80, 45.0, 0, 50, &res) == 0);
    assert(res.trip_count > 0);
    assert(res.range_feasible == 1);
    assert(res.status == TS_SOLVER_BEST_FOUND || res.status == TS_SOLVER_BEST_FOUND_LATE);
    printf("[PASS] test_v201_parallel_time_aware_uses_idle_tractor\n");
}

static void test_v210_day_cab_300mi_limit_requires_sleeper(void) {
    /* LA(0) -> SF(1) = 383.5 mi > 300 mi */
    ts_order_t ord_long = {
        .id = 1, .origin_terminal = 0, .dest_terminal = 1,
        .weight_lbs = 20000, .volume_cuft = 1000, .pallets = 8,
        .required_type = TS_TRAILER_DRY_VAN, .due_in_hours = 24.0
    };
    ts_tractor_t dc = { .id = 1, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .cab_type = TS_CAB_DAY_CAB, .mpg = 5.9, .curb_weight_lbs = 16800, .gcwr_lbs = 80000 };
    ts_tractor_t sl = { .id = 2, .terminal_id = 2, .status = TS_EQUIP_AVAILABLE, .cab_type = TS_CAB_SLEEPER, .mpg = 6.3, .curb_weight_lbs = 19500, .gcwr_lbs = 80000 };
    ts_trailer_t trl = { .id = 10, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 };

    ts_dispatch_result_t res;
    /* V2.5+: LA->SF (383.5 mi <= 450 mi hard max) IS now feasible with Day Cab (overnight hotel tier) */
    assert(ts_run_dispatch_timed(&ord_long, 1, &dc, 1, &trl, 1, CA_DIST, 5, 0.00010, 0.65, 6.50, 45.0, 0, 50, &res) == 0);
    assert(res.range_feasible == 1);
    /* SD(2)->SAC(3) (504.1 mi > 450 mi hard max) -> Day Cab alone must be rejected with -30 */
    ts_order_t ord_over450 = ord_long;
    ord_over450.origin_terminal = 2;
    ord_over450.dest_terminal = 3;
    ts_tractor_t dc_sd = dc;
    dc_sd.terminal_id = 2;
    ts_trailer_t trl_sd = trl;
    trl_sd.terminal_id = 2;
    assert(ts_run_dispatch_timed(&ord_over450, 1, &dc_sd, 1, &trl_sd, 1, CA_DIST, 5, 0.00010, 0.65, 6.50, 45.0, 0, 50, &res) == -30);
    /* Both available -> chooses Sleeper (id=2) */
    ts_tractor_t both_sd[2] = { dc_sd, sl };
    assert(ts_run_dispatch_timed(&ord_over450, 1, both_sd, 2, &trl_sd, 1, CA_DIST, 5, 0.00010, 0.65, 6.50, 45.0, 0, 50, &res) == 0);
    assert(res.range_feasible == 1);
    for (int i = 0; i < res.trip_count; ++i) {
        assert(res.trips[i].tractor_id == 2);
    }
    printf("[PASS] test_v210_day_cab_450mi_hard_max_requires_sleeper\n");
}


static void test_v220_dock_preload_penalty_and_rejects(void) {
    assert(ts_calc_dock_minutes(0, 15, 2) == 0);
    assert(ts_calc_dock_minutes(3, 15, 2) == 21);
    assert(ts_calc_dock_minutes(26, 15, 2) == 67);

    int preloaded = 0, hook_used = 0;
    int depart = ts_compute_preload_depart_min(120, 0, 25, 15, &preloaded, &hook_used);
    assert(preloaded == 1);
    assert(hook_used == 15);
    assert(depart == 135);

    double pen = ts_compute_late_penalty_usd(2, 300.0);
    assert(fabs(pen - 600.0) < 0.01);

    int min_phys = 0;
    int inf = ts_order_is_physically_infeasible(120.8, 45.0, 10, 15, 2, 180, &min_phys);
    assert(inf == 1);
    assert(min_phys == 231);

    printf("[PASS] test_v220_dock_preload_penalty_and_rejects\n");
}


static void test_v240_day_cab_two_tier_hotel_fee(void) {
    assert(fabs(ts_calc_day_cab_hotel_fee_usd(1, 220.2, 300.0, 420.0, 150.0) - 0.0) < 0.01);
    assert(fabs(ts_calc_day_cab_hotel_fee_usd(1, 383.5, 300.0, 420.0, 150.0) - 150.0) < 0.01);
    assert(fabs(ts_calc_day_cab_hotel_fee_usd(0, 383.5, 300.0, 420.0, 150.0) - 0.0) < 0.01);
    assert(fabs(ts_calc_day_cab_hotel_fee_usd(1, 504.1, 300.0, 420.0, 150.0) - 0.0) < 0.01);
    printf("[PASS] test_v240_day_cab_two_tier_hotel_fee\n");
}

static void test_v300_compare_economic_first(void) {
    ts_dispatch_result_t higher_profit;
    ts_dispatch_result_t fewer_late;
    memset(&higher_profit, 0, sizeof(higher_profit));
    memset(&fewer_late, 0, sizeof(fewer_late));

    /* Profit DESC beats late_order_count */
    higher_profit.total_profit = 5000.0;
    higher_profit.late_order_count = 2;
    higher_profit.total_late_min = 10;

    fewer_late.total_profit = 100.0;
    fewer_late.late_order_count = 1;
    fewer_late.total_late_min = 90;

    assert(ts_compare_plans(&higher_profit, &fewer_late) < 0);
    assert(ts_compare_plans(&fewer_late, &higher_profit) > 0);

    /* Tie-breaker 2: equal profit -> fewer late orders */
    fewer_late.total_profit = 5000.0;
    assert(ts_compare_plans(&fewer_late, &higher_profit) < 0);

    /* Tie-breaker 3: equal profit & late count -> fewer late minutes */
    higher_profit.late_order_count = 1;
    assert(ts_compare_plans(&higher_profit, &fewer_late) < 0);

    /* Tie-breaker 4: equal profit/late -> fewer day_cab_return_bobtail_miles */
    fewer_late.total_late_min = 10;
    fewer_late.day_cab_return_bobtail_miles = 120.8;
    higher_profit.day_cab_return_bobtail_miles = 0.0;
    assert(ts_compare_plans(&higher_profit, &fewer_late) < 0);

    printf("[PASS] test_v300_compare_economic_first\n");
}

static void test_v260_v340_synced_core_features(void) {
    /* 1. Manual reposition short recovery capped at $150 hotel fee */
    int rtype = -1;
    assert(fabs(ts_calc_manual_reposition_recovery_cost_usd(0, 81.1, 100.0, 2.0, 150.0, &rtype) - 0.0) < 0.01 && rtype == 0);
    assert(fabs(ts_calc_manual_reposition_recovery_cost_usd(1, 22.0, 100.0, 2.0, 150.0, &rtype) - 44.0) < 0.01 && rtype == 1);
    assert(fabs(ts_calc_manual_reposition_recovery_cost_usd(1, 81.1, 100.0, 2.0, 150.0, &rtype) - 150.0) < 0.01 && rtype == 1);
    assert(fabs(ts_calc_manual_reposition_recovery_cost_usd(1, 120.8, 100.0, 2.0, 150.0, &rtype) - 150.0) < 0.01 && rtype == 2);

    /* 2. Liquid pump timing */
    assert(ts_calc_liquid_pump_minutes(6000.0, 100.0) == 60);
    assert(ts_calc_liquid_pump_minutes(5000.0, 0.0) == 50);

    /* 3. Tanker subtype, Dirty washout rejection, and no consolidation */
    ts_trailer_t tanker;
    memset(&tanker, 0, sizeof(tanker));
    tanker.id = 10;
    tanker.terminal_id = 0;
    tanker.status = TS_EQUIP_AVAILABLE;
    tanker.type = TS_TRAILER_TANKER;
    tanker.subtype = TS_SUBTYPE_FOOD_GRADE;
    tanker.tank_clean_status = TS_TANK_CLEAN;
    tanker.empty_weight_lbs = 14700.0;
    tanker.max_payload_lbs = 50300.0;
    tanker.max_volume_gal = 6500.0;

    ts_order_t liq;
    memset(&liq, 0, sizeof(liq));
    liq.id = 1;
    liq.origin_terminal = 0;
    liq.dest_terminal = 1;
    liq.required_type = TS_TRAILER_TANKER;
    liq.required_subtype = TS_SUBTYPE_FOOD_GRADE;
    liq.weight_lbs = 45000.0;
    liq.volume_gal = 6000.0;

    assert(ts_is_dedicated_order(&liq) == 1);
    assert(ts_can_load_order(&tanker, &liq) == 1);
    liq.required_subtype = TS_SUBTYPE_CHEMICAL;
    assert(ts_can_load_order(&tanker, &liq) == 0);
    liq.required_subtype = TS_SUBTYPE_FOOD_GRADE;
    tanker.tank_clean_status = TS_TANK_DIRTY;
    assert(ts_can_load_order(&tanker, &liq) == 0);
    tanker.tank_clean_status = TS_TANK_CLEAN;
    tanker.used_orders_count = 1;
    assert(ts_can_load_order(&tanker, &liq) == 0);

    /* 4. Side Skirt payload deduction (-180 lbs) & MPG bonus (+5.6%) */
    ts_trailer_t dv;
    memset(&dv, 0, sizeof(dv));
    dv.type = TS_TRAILER_DRY_VAN;
    dv.empty_weight_lbs = 12380.0;
    dv.max_payload_lbs = 52620.0;
    ts_tractor_t trk;
    memset(&trk, 0, sizeof(trk));
    trk.curb_weight_lbs = 16800.0;
    trk.gcwr_lbs = 80000.0;
    double base_cap = ts_effective_max_payload_lbs(&dv, &trk);
    dv.has_side_skirt = 1;
    dv.skirt_weight_lbs = 180.0;
    dv.skirt_fuel_bonus_pct = 0.056;
    assert(fabs(ts_effective_max_payload_lbs(&dv, &trk) - (base_cap - 180.0)) < 1e-6);

    ts_trip_cost_input_t cin = { 20000.0, 200.0, 0.0, 0.0001, 0.65, 6.5, 6.8, 0.0 };
    ts_trip_cost_result_t cout_base, cout_skirt;
    assert(ts_calculate_trip_cost(&cin, &cout_base) == 0);
    cin.trailer_fuel_bonus_pct = 0.056;
    assert(ts_calculate_trip_cost(&cin, &cout_skirt) == 0);
    assert(cout_skirt.fuel_cost_usd < cout_base.fuel_cost_usd);

    /* 5. Reefer combined empty weight & GCWR payload */
    ts_trailer_t rf;
    memset(&rf, 0, sizeof(rf));
    rf.type = TS_TRAILER_REEFER;
    rf.empty_weight_lbs = 13700.0 + 1948.0; /* Utility 3000R + TK S-600 */
    rf.max_payload_lbs = 65000.0 - rf.empty_weight_lbs;
    rf.reefer_unit_weight_lbs = 1948.0;
    rf.reefer_fuel_tank_gal = 50.0;
    rf.reefer_fuel_burn_gph = 0.8;
    assert(fabs(rf.max_payload_lbs - 49352.0) < 1e-6);
    assert(fabs(ts_effective_max_payload_lbs(&rf, &trk) - (80000.0 - 16800.0 - 15648.0)) < 1e-6);

    printf("[PASS] test_v260_v340_synced_core_features\n");
}


static void test_v350_v470_synced_core_features(void) {
    /* 1. Reefer 3-mode dyed diesel cost */
    double frozen_cost = ts_calc_reefer_fuel_cost_usd(TS_TEMP_FROZEN, 10.0, 0.8, 0.2, 5.90);
    double ambient_cost = ts_calc_reefer_fuel_cost_usd(TS_TEMP_AMBIENT, 10.0, 0.8, 0.2, 5.90);
    assert(fabs(frozen_cost - 47.20) < 1e-6);
    assert(fabs(ambient_cost - 11.80) < 1e-6);

    /* 2. Pre-Trip / Post-Trip windows & pickup wait */
    int pt_s = 0, pt_e = 0, po_s = 0, po_e = 0;
    assert(ts_calc_pre_trip_window(0, 15, &pt_s, &pt_e) == 15);
    assert(pt_s == 0 && pt_e == 15);
    assert(ts_calc_post_trip_window(500, 15, &po_s, &po_e) == 515);
    assert(po_s == 500 && po_e == 515);
    assert(ts_calc_pickup_wait_min(100, 180) == 80);
    assert(ts_calc_pickup_wait_min(200, 180) == 0);

    /* 3. Single Check-in/BOL per terminal stop */
    assert(ts_calc_load_dock_minutes_single_bol(10, 15, 2, 0) == 35);
    assert(ts_calc_load_dock_minutes_single_bol(10, 15, 2, 1) == 20);

    /* 4. Odometer & TRU hours accumulation */
    ts_tractor_t trk; memset(&trk, 0, sizeof(trk));
    ts_trailer_t trl; memset(&trl, 0, sizeof(trl));
    trl.type = TS_TRAILER_REEFER;
    ts_accumulate_odometer_and_tru(&trk, &trl, 20.0, 380.0, 1, TS_TEMP_FROZEN, 480, 30, 30);
    ts_accumulate_odometer_and_tru(&trk, &trl, 0.0, 380.0, 1, TS_TEMP_AMBIENT, 420, 30, 30);
    assert(fabs(trk.odometer_miles - 780.0) < 1e-6);
    assert(fabs(trl.odometer_miles - 780.0) < 1e-6);
    assert(fabs(trl.reefer_engine_hours - 11.0) < 1e-6);

    /* 5. General batch permutations (3! = 6) */
    int perms[32][TS_MAX_ORDERS];
    assert(ts_generate_batch_orderings(3, perms, 32) == 6);

    /* 6. Fixed 365-day calendar & next-month clamping */
    int m = 0, dom = 0, wd = 0;
    ts_calendar_from_abs_day(30, &m, &dom, &wd); /* Jan 31 */
    assert(m == 0 && dom == 31);
    int d_jan31 = 30 * 1440;
    int delta_feb = ts_next_month_delta_minutes(d_jan31);
    ts_calendar_from_abs_day((d_jan31 + delta_feb) / 1440, &m, &dom, &wd);
    assert(m == 1 && dom == 28); /* clamped to Feb 28 */

    int d_mar31 = (31 + 28 + 30) * 1440; /* Mar 31 */
    int delta_apr = ts_next_month_delta_minutes(d_mar31);
    ts_calendar_from_abs_day((d_mar31 + delta_apr) / 1440, &m, &dom, &wd);
    assert(m == 3 && dom == 30); /* clamped to Apr 30 */

    printf("[PASS] test_v350_v470_synced_core_features\n");
}


static void test_v480_v624_synced_core_features(void) {
    /* Grain bulk-only */
    assert(ts_grain_fits_capacity(45000.0, 1200.0, 0, 56040.0, 1457.0) == 1);
    assert(ts_grain_fits_capacity(45000.0, 1200.0, 2, 56040.0, 1457.0) == 0);

    /* Effective road speed with traffic, work zone, weather & incidents */
    assert(fabs(ts_calc_effective_edge_speed_mph(55.0, 1.0, 1.0, 1.0, 1.0, 0) - 55.0) < 1e-6);
    assert(fabs(ts_calc_effective_edge_speed_mph(55.0, 1.0, 1.0, 0.60, 1.0, 0) - 33.0) < 1e-6);
    assert(fabs(ts_calc_effective_edge_speed_mph(55.0, 1.0, 1.0, 1.0, 0.45, 0) - 24.75) < 1e-6);
    assert(fabs(ts_calc_effective_edge_speed_mph(55.0, 1.0, 1.0, 0.60, 1.0, 1) - 0.0) < 1e-6);

    /* Seasons & rate floor */
    assert(fabs(ts_get_season_month_multiplier(1) - 0.90) < 1e-6);  /* Feb */
    assert(fabs(ts_get_season_month_multiplier(11) - 1.18) < 1e-6); /* Dec */
    assert(fabs(ts_apply_rate_floor(0.75) - 0.90) < 1e-6);
    assert(fabs(ts_calc_dynamic_rate_per_lb_mile(0.000115, 0.90, 1.0, -0.10) - 0.000115 * 0.90) < 1e-9);

    /* Realistic Class 8 PM defaults */
    assert(TS_DEFAULT_TRACTOR_PM_WARN_MILES == 25000);
    assert(TS_DEFAULT_TRACTOR_PM_OVERDUE_MILES == 30000);
    assert(TS_DEFAULT_TRAILER_PM_WARN_MILES == 30000);
    assert(TS_DEFAULT_TRAILER_PM_OVERDUE_MILES == 40000);
    assert(TS_DEFAULT_TRU_PM_WARN_HOURS == 1500);
    assert(TS_DEFAULT_TRU_PM_OVERDUE_HOURS == 2000);

    /* Weather-linked NPC crash risk & closure action */
    double p_clear = ts_get_edge_crash_prob_15m(0, TS_WX_CLEAR, 12.0, 0);
    double p_snow  = ts_get_edge_crash_prob_15m(0, TS_WX_SNOW, 12.0, 0);
    double p_blizz = ts_get_edge_crash_prob_15m(0, TS_WX_BLIZZARD, 12.0, 0);
    assert(p_clear < p_snow && p_snow < p_blizz);
    assert(ts_decide_closure_action(1, 0, 1, 50.0, 200.0) == TS_CLOSURE_TRAPPED);
    assert(ts_decide_closure_action(0, 1, 1, 90.0, 140.0) == TS_CLOSURE_DETOURING);
    assert(ts_decide_closure_action(0, 1, 1, 200.0, 120.0) == TS_CLOSURE_HOLDING);
    assert(ts_decide_closure_action(0, 1, 0, 0.0, 120.0) == TS_CLOSURE_HOLDING);

    /* Asymmetric diurnal curve: 05:00 min, 15:00 max */
    assert(fabs(ts_weather_diurnal_factor(5.0 * 60.0) - 0.0) < 1e-6);
    assert(fabs(ts_weather_diurnal_factor(15.0 * 60.0) - 1.0) < 1e-6);

    printf("[PASS] test_v480_v624_synced_core_features\n");
}

int main(void) {
    test_cost_calculation();
    test_allocation_constraints_and_gcwr();
    test_dispatch_gcwr_selects_lighter_trailer();
    test_dispatch_consolidation_and_multistop();
    test_explicit_bobtail_and_empty_reposition();
    test_pdp_en_route_pickup();
    test_pdp_drop_then_pickup();
    test_joint_tractor_trailer_selection();
    test_v2_timing_45mph_and_late_fallback();
    test_v201_parallel_time_aware_uses_idle_tractor();
    test_v210_day_cab_300mi_limit_requires_sleeper();
    test_v220_dock_preload_penalty_and_rejects();
    test_v240_day_cab_two_tier_hotel_fee();
    test_v300_compare_economic_first();
    test_v260_v340_synced_core_features();
    test_v350_v470_synced_core_features();
    test_v480_v624_synced_core_features();
    printf("All C11 core tests passed (17/17).\n");
    return 0;
}
