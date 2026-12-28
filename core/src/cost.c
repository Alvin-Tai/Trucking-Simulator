#include "trucking_core.h"

int ts_calculate_trip_cost(const ts_trip_cost_input_t *in, ts_trip_cost_result_t *out) {
    if (!in || !out) return -1;
    if (in->tractor_mpg <= 0.0) return -2;
    if (in->weight_lbs < 0.0 || in->loaded_miles < 0.0 || in->empty_miles < 0.0) return -3;
    if (in->rate_per_lb_mile < 0.0 || in->driver_cpm < 0.0 || in->diesel_price < 0.0) return -4;

    double total_miles = in->loaded_miles + in->empty_miles;
    double bonus = in->trailer_fuel_bonus_pct > 0.0 ? in->trailer_fuel_bonus_pct : 0.0;
    double effective_mpg = in->tractor_mpg * (1.0 + bonus);
    double revenue = in->weight_lbs * in->loaded_miles * in->rate_per_lb_mile;
    double driver_cost = total_miles * in->driver_cpm;
    double fuel_cost = (total_miles / effective_mpg) * in->diesel_price;

    out->total_actual_miles = total_miles;
    out->revenue_usd = revenue;
    out->driver_cost_usd = driver_cost;
    out->fuel_cost_usd = fuel_cost;
    out->reefer_fuel_cost_usd = 0.0;
    out->estimated_profit_usd = revenue - driver_cost - fuel_cost;
    return 0;
}
