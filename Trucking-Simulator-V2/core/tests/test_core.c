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
    assert(res.late_order_count == 1);
    assert(res.total_late_min == 192);
    assert(res.order_schedules[0].on_time == 0);
    assert(res.order_schedules[1].on_time == 1);
    assert(res.order_schedules[2].on_time == 1);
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
    ts_tractor_t both[2] = { dc, sl };
    ts_trailer_t trl = { .id = 10, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN, .empty_weight_lbs = 12380, .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26 };

    ts_dispatch_result_t res;
    /* Only Day Cab -> must reject with -30 */
    assert(ts_run_dispatch_timed(&ord_long, 1, &dc, 1, &trl, 1, CA_DIST, 5, 0.00010, 0.65, 6.50, 45.0, 0, 50, &res) == -30);
    /* Both available -> must choose Sleeper (id=2) even though Day Cab is at LA */
    assert(ts_run_dispatch_timed(&ord_long, 1, both, 2, &trl, 1, CA_DIST, 5, 0.00010, 0.65, 6.50, 45.0, 0, 50, &res) == 0);
    assert(res.range_feasible == 1);
    for (int i = 0; i < res.trip_count; ++i) {
        assert(res.trips[i].tractor_id == 2);
    }
    printf("[PASS] test_v210_day_cab_300mi_limit_requires_sleeper\n");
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

static void test_v250_compare_late_count_first(void) {
    ts_dispatch_result_t fewer_late;
    ts_dispatch_result_t less_late_min;
    memset(&fewer_late, 0, sizeof(fewer_late));
    memset(&less_late_min, 0, sizeof(less_late_min));

    fewer_late.late_order_count = 1;
    fewer_late.total_late_min = 90;
    fewer_late.total_profit = 100.0;

    less_late_min.late_order_count = 2;
    less_late_min.total_late_min = 10;
    less_late_min.total_profit = 5000.0;

    assert(ts_compare_plans(&fewer_late, &less_late_min) < 0);
    assert(ts_compare_plans(&less_late_min, &fewer_late) > 0);

    /* Same late_order_count: lower total_late_min wins */
    less_late_min.late_order_count = 1;
    assert(ts_compare_plans(&less_late_min, &fewer_late) < 0);

    /* Same late_order_count & total_late_min: higher profit wins */
    fewer_late.total_late_min = 10;
    assert(ts_compare_plans(&less_late_min, &fewer_late) < 0);

    printf("[PASS] test_v250_compare_late_count_first\n");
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
    test_v250_compare_late_count_first();
    printf("All C11 core tests passed (14/14).\n");
    return 0;
}
