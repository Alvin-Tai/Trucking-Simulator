#include <stdio.h>
#include <math.h>
#include <assert.h>
#include "trucking_core.h"

static void test_cost_calculation(void) {
    ts_trip_cost_input_t in = {
        .weight_lbs = 40000.0,
        .loaded_miles = 383.5, /* LA -> SF */
        .empty_miles = 0.0,
        .rate_per_lb_mile = 0.00010,
        .driver_cpm = 0.65,
        .diesel_price = 3.80,
        .tractor_mpg = 5.9
    };
    ts_trip_cost_result_t out;
    int rc = ts_calculate_trip_cost(&in, &out);
    assert(rc == 0);
    assert(fabs(out.revenue_usd - 1534.0) < 0.01);
    assert(fabs(out.driver_cost_usd - (383.5 * 0.65)) < 0.01);
    assert(fabs(out.fuel_cost_usd - (383.5 / 5.9 * 3.80)) < 0.01);
    assert(fabs(out.estimated_profit_usd - (out.revenue_usd - out.driver_cost_usd - out.fuel_cost_usd)) < 0.01);
    printf("[PASS] test_cost_calculation (profit=$%.2f)\n", out.estimated_profit_usd);
}

static void test_allocation_constraints(void) {
    ts_trailer_t trl = {
        .id = 1, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE,
        .type = TS_TRAILER_DRY_VAN,
        .max_payload_lbs = 52620.0, .max_volume_cuft = 4066.0, .max_pallets = 26,
        .used_weight_lbs = 0.0, .used_volume_cuft = 0.0, .used_pallets = 0
    };
    ts_order_t ord_ok = { .id = 10, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 20000, .volume_cuft = 1500, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_wrong_origin = { .id = 11, .origin_terminal = 2, .dest_terminal = 1, .weight_lbs = 1000, .volume_cuft = 100, .pallets = 1, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_overweight = { .id = 12, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 60000, .volume_cuft = 1000, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_overvol = { .id = 13, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 10000, .volume_cuft = 4500, .pallets = 10, .required_type = TS_TRAILER_DRY_VAN };
    ts_order_t ord_overpallet = { .id = 14, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 10000, .volume_cuft = 1000, .pallets = 27, .required_type = TS_TRAILER_DRY_VAN };

    assert(ts_can_load_order(&trl, &ord_ok) == 1);
    assert(ts_can_load_order(&trl, &ord_wrong_origin) == 0);
    assert(ts_can_load_order(&trl, &ord_overweight) == 0);
    assert(ts_can_load_order(&trl, &ord_overvol) == 0);
    assert(ts_can_load_order(&trl, &ord_overpallet) == 0);
    printf("[PASS] test_allocation_constraints\n");
}

static void test_dispatch_consolidation(void) {
    /* 0=LA, 1=SF, 2=SD */
    double dist[9] = {
        0.0,   383.5, 120.8,
        383.5, 0.0,   504.1,
        120.8, 504.1, 0.0
    };
    ts_order_t orders[2] = {
        { .id = 1, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 18000, .volume_cuft = 1200, .pallets = 8, .required_type = TS_TRAILER_DRY_VAN },
        { .id = 2, .origin_terminal = 0, .dest_terminal = 1, .weight_lbs = 15000, .volume_cuft = 1100, .pallets = 8, .required_type = TS_TRAILER_DRY_VAN }
    };
    ts_tractor_t tractors[1] = {
        { .id = 101, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .mpg = 5.9 }
    };
    ts_trailer_t trailers[1] = {
        { .id = 201, .terminal_id = 0, .status = TS_EQUIP_AVAILABLE, .type = TS_TRAILER_DRY_VAN,
          .max_payload_lbs = 52620, .max_volume_cuft = 4066, .max_pallets = 26,
          .used_weight_lbs = 0, .used_volume_cuft = 0, .used_pallets = 0 }
    };
    ts_dispatch_result_t res;
    int rc = ts_run_dispatch(orders, 2, tractors, 1, trailers, 1, dist, 3, 0.00010, 0.65, 3.80, 50, &res);
    assert(rc == 0);
    assert(res.allocation_count == 2);
    assert(res.trip_count == 1);
    assert(fabs(res.trips[0].weight_lbs - 33000.0) < 0.01);
    assert(res.status == TS_SOLVER_FEASIBLE || res.status == TS_SOLVER_BEST_FOUND);
    printf("[PASS] test_dispatch_consolidation (trips=%d, status=%d, profit=$%.2f)\n",
           res.trip_count, res.status, res.total_profit);
}

int main(void) {
    test_cost_calculation();
    test_allocation_constraints();
    test_dispatch_consolidation();
    printf("All C11 core tests passed.\n");
    return 0;
}
