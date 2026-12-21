#ifndef TRUCKING_CORE_H
#define TRUCKING_CORE_H

#ifdef __cplusplus
extern "C" {
#endif

#define TS_MAX_TERMINALS 16
#define TS_MAX_ORDERS    64
#define TS_MAX_TRUCKS    32
#define TS_MAX_TRAILERS  32
#define TS_MAX_TRIPS     128

typedef enum {
    TS_SOLVER_NONE = 0,
    TS_SOLVER_FEASIBLE = 1,
    TS_SOLVER_BEST_FOUND = 2,
    TS_SOLVER_OPTIMAL = 3
} ts_solver_status_t;

typedef enum {
    TS_TRAILER_DRY_VAN = 1
} ts_trailer_type_t;

typedef enum {
    TS_EQUIP_AVAILABLE = 0,
    TS_EQUIP_ASSIGNED = 1,
    TS_EQUIP_IN_TRANSIT = 2,
    TS_EQUIP_LOADING = 3,
    TS_EQUIP_UNLOADING = 4,
    TS_EQUIP_MAINTENANCE = 5,
    TS_EQUIP_ARCHIVED = 6
} ts_equip_status_t;

typedef struct {
    double weight_lbs;
    double loaded_miles;
    double empty_miles;
    double rate_per_lb_mile;
    double driver_cpm;
    double diesel_price;
    double tractor_mpg;
} ts_trip_cost_input_t;

typedef struct {
    double revenue_usd;
    double driver_cost_usd;
    double fuel_cost_usd;
    double estimated_profit_usd;
    double total_actual_miles;
} ts_trip_cost_result_t;

typedef struct {
    int id;
    int origin_terminal;
    int dest_terminal;
    double weight_lbs;
    double volume_cuft;
    int pallets;
    ts_trailer_type_t required_type;
} ts_order_t;

typedef struct {
    int id;
    int terminal_id;
    ts_equip_status_t status;
    ts_trailer_type_t type;
    double max_payload_lbs;
    double max_volume_cuft;
    int max_pallets;
    double used_weight_lbs;
    double used_volume_cuft;
    int used_pallets;
} ts_trailer_t;

typedef struct {
    int id;
    int terminal_id;
    ts_equip_status_t status;
    double mpg;
} ts_tractor_t;

typedef struct {
    int order_id;
    int trailer_id;
    int origin_terminal;
    int dest_terminal;
    double weight_lbs;
    double volume_cuft;
    int pallets;
} ts_allocation_t;

typedef struct {
    int tractor_id;
    int trailer_id;
    int origin_terminal;
    int dest_terminal;
    double empty_miles;
    double loaded_miles;
    double weight_lbs;
    ts_trip_cost_result_t economics;
} ts_trip_t;

typedef struct {
    ts_solver_status_t status;
    int iterations;
    int stopped_by_user;
    int allocation_count;
    ts_allocation_t allocations[TS_MAX_ORDERS];
    int trip_count;
    ts_trip_t trips[TS_MAX_TRIPS];
    double total_revenue;
    double total_driver_cost;
    double total_fuel_cost;
    double total_profit;
} ts_dispatch_result_t;

/* Economic calculation API */
int ts_calculate_trip_cost(const ts_trip_cost_input_t *in, ts_trip_cost_result_t *out);

/* Trailer Allocation API (multi-order consolidation with full constraint checks) */
int ts_can_load_order(const ts_trailer_t *trailer, const ts_order_t *order);
int ts_allocate_orders(
    const ts_order_t *orders, int order_count,
    ts_trailer_t *trailers, int trailer_count,
    ts_allocation_t *out_allocs, int *out_alloc_count
);

/* Dispatch Optimizer API (Greedy Feasible -> Local Search Best Found) */
int ts_run_dispatch(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    const double *distance_matrix, int terminal_count,
    double rate_per_lb_mile, double driver_cpm, double diesel_price,
    int max_iterations,
    ts_dispatch_result_t *out_result
);

#ifdef __cplusplus
}
#endif

#endif /* TRUCKING_CORE_H */
