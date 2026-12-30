#ifndef TRUCKING_CORE_H
#define TRUCKING_CORE_H

#ifdef __cplusplus
extern "C" {
#endif

#define TS_MAX_TERMINALS         16
#define TS_MAX_ORDERS            64
#define TS_MAX_TRUCKS            32
#define TS_MAX_TRAILERS          32
#define TS_MAX_TRIPS             128
#define TS_MAX_STOPS             64
#define TS_FEDERAL_MAX_GCWR_LBS  80000.0
#define TS_DEFAULT_AVG_SPEED_MPH 45.0
#define TS_DEFAULT_DAY_CAB_HARD_MAX_MILES 450.0
#define TS_DEFAULT_DAY_CAB_RETURN_THRESHOLD_MILES 150.0
#define TS_DEFAULT_SHORT_RECOVERY_MILES 100.0
#define TS_DEFAULT_SHORT_RECOVERY_RATE 2.0
#define TS_DEFAULT_LIQUID_PUMP_GPM 100.0
#define TS_DEFAULT_DAY_CAB_MAX_MILES TS_DEFAULT_DAY_CAB_HARD_MAX_MILES
#define TS_DEFAULT_DUE_HOURS     24.0
#define TS_DEFAULT_REEFER_DIESEL_PRICE      5.90
#define TS_DEFAULT_REEFER_AMBIENT_BURN_GPH  0.20
#define TS_DEFAULT_PRE_TRIP_MINUTES         15
#define TS_DEFAULT_POST_TRIP_MINUTES        15
#define TS_DEFAULT_DECLARED_VALUE_USD       1000.0

typedef enum {
    TS_SOLVER_NONE = 0,
    TS_SOLVER_FEASIBLE = 1,
    TS_SOLVER_BEST_FOUND = 2,
    TS_SOLVER_OPTIMAL = 3,
    TS_SOLVER_BEST_FOUND_LATE = 4
} ts_solver_status_t;

typedef enum {
    TS_TRAILER_DRY_VAN = 1,
    TS_TRAILER_REEFER = 2,
    TS_TRAILER_TANKER = 3
} ts_trailer_type_t;

typedef enum {
    TS_SUBTYPE_NONE = 0,
    TS_SUBTYPE_FOOD_GRADE = 1,
    TS_SUBTYPE_CHEMICAL = 2
} ts_trailer_subtype_t;

typedef enum {
    TS_TANK_CLEAN = 0,
    TS_TANK_DIRTY = 1
} ts_tank_clean_status_t;

typedef enum {
    TS_CAB_UNKNOWN = 0,
    TS_CAB_DAY_CAB = 1,
    TS_CAB_SLEEPER = 2
} ts_cab_type_t;

typedef enum {
    TS_EQUIP_AVAILABLE = 0,
    TS_EQUIP_ASSIGNED = 1,
    TS_EQUIP_IN_TRANSIT = 2,
    TS_EQUIP_LOADING = 3,
    TS_EQUIP_UNLOADING = 4,
    TS_EQUIP_MAINTENANCE = 5,
    TS_EQUIP_ARCHIVED = 6,
    TS_EQUIP_WASHING = 7
} ts_equip_status_t;

typedef enum {
    TS_LEG_BOBTAIL = 0,
    TS_LEG_EMPTY = 1,
    TS_LEG_LOADED = 2
} ts_leg_type_t;

typedef enum {
    TS_TEMP_NONE = 0,
    TS_TEMP_AMBIENT = 1,
    TS_TEMP_CHILLED = 2,
    TS_TEMP_FROZEN = 3
} ts_temp_mode_t;

typedef struct {
    double weight_lbs;
    double loaded_miles;
    double empty_miles;
    double rate_per_lb_mile;
    double driver_cpm;
    double diesel_price;
    double tractor_mpg;
    double trailer_fuel_bonus_pct; /* V3.3.0: e.g., 0.056 for +5.6% MPG (0 for Bobtail) */
} ts_trip_cost_input_t;

typedef struct {
    double revenue_usd;
    double driver_cost_usd;
    double fuel_cost_usd;
    double estimated_profit_usd;
    double total_actual_miles;
    double reefer_fuel_cost_usd; /* V3.5.0: dyed off-highway diesel for Reefer TRU */
} ts_trip_cost_result_t;

typedef struct {
    int id;
    int origin_terminal;
    int dest_terminal;
    double weight_lbs;
    double volume_cuft;
    int pallets;
    ts_trailer_type_t required_type;
    /* V2.0.0 timing fields (0 / <=0 defaults to 24h = 1440 min for backward compatibility) */
    double due_in_hours;
    int earliest_pickup_min; /* reserved (-1 or 0 = unused) */
    int service_minutes;     /* reserved (0 = unused) */
    /* V2.8.0–V3.1.2 Tanker & Dedicated fields */
    ts_trailer_subtype_t required_subtype;
    double volume_gal;
    int dedicated_only;
    /* V3.5.0–V4.7.0 Reefer temp mode & cargo declared value */
    ts_temp_mode_t temp_mode;
    double declared_value_usd;
} ts_order_t;

typedef struct {
    int id;
    int terminal_id;
    ts_equip_status_t status;
    ts_trailer_type_t type;
    double empty_weight_lbs;
    double max_payload_lbs;
    double max_volume_cuft;
    int max_pallets;
    double used_weight_lbs;
    double used_volume_cuft;
    int used_pallets;
    /* V2.8.0–V3.4.0 Tanker, Wash, Side Skirt & Reefer fields */
    ts_trailer_subtype_t subtype;
    ts_tank_clean_status_t tank_clean_status;
    double max_volume_gal;
    double used_volume_gal;
    int used_orders_count;
    int has_side_skirt;
    double skirt_weight_lbs;
    double skirt_fuel_bonus_pct;
    double reefer_unit_weight_lbs;
    double reefer_fuel_tank_gal;
    double reefer_fuel_burn_gph;
    double reefer_engine_hours;
    /* V4.6.0 odometer & PM tracking */
    double odometer_miles;
    double last_pm_miles;
    double last_tru_pm_hours;
} ts_trailer_t;

typedef struct {
    int id;
    int terminal_id;
    ts_equip_status_t status;
    ts_cab_type_t cab_type;
    double mpg;
    double curb_weight_lbs;
    double gcwr_lbs;
    /* V2.0.0 reserved timing & HOS fields */
    int available_at_min;
    int hos_drive_used_min;
    int rest_until_min;
    /* V4.6.0 odometer & PM tracking */
    double odometer_miles;
    double last_pm_miles;
} ts_tractor_t;

typedef struct {
    int order_id;
    int trailer_id;
    int origin_terminal;
    int dest_terminal;
    double weight_lbs;
    double volume_cuft;
    int pallets;
    int is_multi_stop;
    int is_pdp;
    int reserved_after_order_id;
} ts_allocation_t;

typedef struct {
    ts_leg_type_t leg_type;
    int is_multi_stop;
    int is_pdp;
    int tractor_id;
    int trailer_id; /* -1 for Bobtail (tractor only) */
    int origin_terminal;
    int dest_terminal;
    double empty_miles;
    double loaded_miles;
    double weight_lbs;
    double volume_cuft;
    int pallets;
    int pickup_count;
    int pickup_order_ids[TS_MAX_ORDERS];
    int drop_count;
    int drop_order_ids[TS_MAX_ORDERS];
    /* V2.0.0 integer-minute timing fields */
    int leg_index;
    int drive_min;
    int service_min;
    int start_min;
    int end_min;
    /* V4.4.0–V4.5.1 time windows, Pre/Post-Trip & single BOL per terminal */
    int pickup_wait_min;
    int pre_trip_start_min;
    int pre_trip_end_min;
    int post_trip_start_min;
    int post_trip_end_min;
    int same_terminal_after_unload;
    ts_trip_cost_result_t economics;
} ts_trip_t;

typedef struct {
    int order_id;
    int deadline_min;
    int delivery_min;
    int slack_min;
    int late_min;
    int on_time;
    int leg_count;
} ts_order_schedule_t;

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
    /* V2.0.0 timing summary & order-centric schedule */
    double avg_speed_mph_used;
    int makespan_min;
    int late_order_count;
    int total_late_min;
    int all_on_time;
    double day_cab_max_miles_used;
    double day_cab_return_bobtail_miles;
    int range_feasible;
    int order_schedule_count;
    ts_order_schedule_t order_schedules[TS_MAX_ORDERS];
} ts_dispatch_result_t;

/* Economic calculation API */
int ts_calculate_trip_cost(const ts_trip_cost_input_t *in, ts_trip_cost_result_t *out);

/* Capacity & Federal 80,000 lbs GCWR helpers */
double ts_effective_max_payload_lbs(const ts_trailer_t *trailer, const ts_tractor_t *tractor);
int ts_can_load_order_with_tractor(const ts_tractor_t *tractor, const ts_trailer_t *trailer, const ts_order_t *order);

/* Trailer Allocation API (multi-order consolidation with full constraint checks) */
int ts_can_load_order(const ts_trailer_t *trailer, const ts_order_t *order);
int ts_allocate_orders(
    const ts_order_t *orders, int order_count,
    ts_trailer_t *trailers, int trailer_count,
    ts_allocation_t *out_allocs, int *out_alloc_count
);

/* V2.0.0 timing annotation & plan comparator */
void ts_annotate_plan_timing(
    ts_dispatch_result_t *plan,
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    double avg_speed_mph,
    int default_service_minutes
);
int ts_compare_plans(const ts_dispatch_result_t *a, const ts_dispatch_result_t *b);

/* Dispatch Optimizer API (V2.0.0: Time-Aware + Multi-Stop LTL + PDP + Joint Selection + GCWR) */
int ts_run_dispatch_timed(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    const double *distance_matrix, int terminal_count,
    double rate_per_lb_mile, double driver_cpm, double diesel_price,
    double avg_speed_mph, int default_service_minutes,
    int max_iterations,
    ts_dispatch_result_t *out_result
);

int ts_run_dispatch(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    const double *distance_matrix, int terminal_count,
    double rate_per_lb_mile, double driver_cpm, double diesel_price,
    int max_iterations,
    ts_dispatch_result_t *out_result
);

/* V2.2.0 dock service, pre-load drop-and-hook, late penalty & physical feasibility helpers */
int ts_calc_dock_minutes(int pallets, int base_dock_minutes, int minutes_per_pallet);
int ts_compute_preload_depart_min(
    int tractor_ready_min, int trailer_ready_min,
    int load_min, int drop_hook_min,
    int *out_preloaded, int *out_drop_hook_used
);
double ts_compute_late_penalty_usd(int late_order_count, double penalty_per_order);
int ts_order_is_physically_infeasible(
    double direct_miles, double avg_speed_mph,
    int pallets, int base_dock_minutes, int minutes_per_pallet,
    int deadline_min, int *out_min_physical_min
);

/* V2.4.0 two-tier Day Cab hotel fee helper */
double ts_calc_day_cab_hotel_fee_usd(
    int is_day_cab, double total_miles,
    double soft_max_miles, double hard_max_miles,
    double hotel_fee_usd
);

/* V2.6.0–V3.4.0 synced helpers */
int ts_is_dedicated_order(const ts_order_t *order);
int ts_calc_liquid_pump_minutes(double volume_gal, double pump_rate_gpm);
double ts_calc_manual_reposition_recovery_cost_usd(
    int is_day_cab, double return_miles,
    double short_recovery_miles, double short_recovery_rate_usd_per_mile,
    double hotel_fee_usd, int *out_type /* 0=none, 1=recovery, 2=hotel */
);

/* V3.5.0–V4.7.0 synced core helpers (Reefer fuel, TRU hrs, Pre/Post-Trip, single BOL, batch perms, calendar) */
double ts_calc_reefer_fuel_cost_usd(
    ts_temp_mode_t temp_mode, double total_hours,
    double unit_burn_gph, double ambient_burn_gph,
    double reefer_diesel_price
);
double ts_calc_tru_hours_for_leg(
    ts_temp_mode_t temp_mode,
    int drive_min, int load_dock_min, int unload_dock_min
);
int ts_calc_pre_trip_window(int ready_min, int pre_trip_minutes, int *out_start_min, int *out_end_min);
int ts_calc_post_trip_window(int final_end_min, int post_trip_minutes, int *out_start_min, int *out_end_min);
int ts_calc_pickup_wait_min(int arrive_or_ready_min, int earliest_pickup_min);
int ts_calc_load_dock_minutes_single_bol(
    int pallets, int base_dock_minutes, int minutes_per_pallet, int same_terminal_after_unload
);
void ts_accumulate_odometer_and_tru(
    ts_tractor_t *tractor, ts_trailer_t *trailer,
    double empty_miles, double loaded_miles,
    int is_loaded_reefer, ts_temp_mode_t temp_mode,
    int drive_min, int load_dock_min, int unload_dock_min
);
int ts_generate_batch_orderings(int n, int out_orders[][TS_MAX_ORDERS], int max_out);
void ts_calendar_from_abs_day(int abs_day, int *out_month_idx, int *out_day_of_month, int *out_weekday_idx);
int ts_next_month_delta_minutes(int sim_time_min);


/* V4.8.0–V6.2.4 synced core constants & helpers (Grain, RoadGraph, Seasons, Weather, Incidents, PM) */
#define TS_RATE_MULTIPLIER_FLOOR 0.90
#define TS_BASE_CRASH_PROB_PER_EDGE_15M 0.00028
#define TS_DEFAULT_DRY_VAN_RATE 0.000115
#define TS_DEFAULT_GRAIN_RATE 0.000125
#define TS_DEFAULT_REEFER_RATE 0.000145
#define TS_DEFAULT_TANKER_RATE 0.000155
#define TS_DEFAULT_TRACTOR_PM_WARN_MILES 25000
#define TS_DEFAULT_TRACTOR_PM_OVERDUE_MILES 30000
#define TS_DEFAULT_TRAILER_PM_WARN_MILES 30000
#define TS_DEFAULT_TRAILER_PM_OVERDUE_MILES 40000
#define TS_DEFAULT_TRU_PM_WARN_HOURS 1500
#define TS_DEFAULT_TRU_PM_OVERDUE_HOURS 2000

typedef enum {
    TS_WX_CLEAR = 0,
    TS_WX_PARTLY_CLOUDY = 1,
    TS_WX_BREEZY = 2,
    TS_WX_LIGHT_RAIN = 3,
    TS_WX_LIGHT_FOG = 4,
    TS_WX_HIGH_WIND = 5,
    TS_WX_HEAVY_RAIN = 6,
    TS_WX_DUST_STORM = 7,
    TS_WX_SNOW = 8,
    TS_WX_TULE_FOG = 9,
    TS_WX_FLASH_FLOOD = 10,
    TS_WX_BLIZZARD = 11
} ts_weather_code_t;

typedef enum {
    TS_CLOSURE_NONE = 0,
    TS_CLOSURE_TRAPPED = 1,
    TS_CLOSURE_DETOURING = 2,
    TS_CLOSURE_HOLDING = 3
} ts_closure_action_t;

/* Grain Hopper bulk-only constraint (V4.10.0) */
int ts_grain_fits_capacity(
    double weight_lbs, double volume_cuft, int pallet_count,
    double max_payload_lbs, double max_volume_cuft
);

/* RoadGraph effective edge speed combining traffic, work zone, weather & incidents (V5.1–V6.2) */
double ts_calc_effective_edge_speed_mph(
    double base_speed_mph,
    double traffic_speed_mult,
    double work_zone_mult,
    double weather_speed_mult,
    double incident_speed_mult,
    int is_closed
);

/* Seasons & dynamic load pricing (V6.0.0) */
double ts_get_season_month_multiplier(int month_idx);
double ts_apply_rate_floor(double combined_mult);
double ts_calc_dynamic_rate_per_lb_mile(
    double base_rate, double month_mult, double holiday_mult, double spot_jitter
);

/* FHWA-calibrated weather-linked NPC crash risk & automatic closure action (V6.2.0) */
double ts_get_weather_crash_mult(ts_weather_code_t wx);
double ts_get_edge_crash_prob_15m(
    int is_urban, ts_weather_code_t wx, double hour_of_day, int is_closed
);
ts_closure_action_t ts_decide_closure_action(
    int on_closed_edge, int ahead_closed, int can_detour,
    double detour_eta_min, double wait_eta_min
);

/* Asymmetric minute-smooth diurnal temperature curve: 05:00 low, 15:00 peak (V6.2.4) */
double ts_weather_diurnal_factor(double min_of_day);

#ifdef __cplusplus
}
#endif

#endif /* TRUCKING_CORE_H */
