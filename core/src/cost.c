#include <math.h>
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

/* ===== V4.8.0–V6.2.4 synced core helpers ===== */

int ts_grain_fits_capacity(
    double weight_lbs, double volume_cuft, int pallet_count,
    double max_payload_lbs, double max_volume_cuft
) {
    if (pallet_count > 0) return 0; /* Grain Hopper is bulk-only, zero pallets */
    if (weight_lbs < 0.0 || volume_cuft < 0.0) return 0;
    return (weight_lbs <= max_payload_lbs + 1e-6) && (volume_cuft <= max_volume_cuft + 1e-6);
}

double ts_calc_effective_edge_speed_mph(
    double base_speed_mph,
    double traffic_speed_mult,
    double work_zone_mult,
    double weather_speed_mult,
    double incident_speed_mult,
    int is_closed
) {
    if (is_closed) return 0.0;
    double base = base_speed_mph > 1.0 ? base_speed_mph : 1.0;
    double t_mult = traffic_speed_mult > 0.05 ? traffic_speed_mult : 0.05;
    double eff_work = (work_zone_mult > 0.0 && work_zone_mult < 1.0) ? work_zone_mult : 1.0;
    double eff_wx = (weather_speed_mult > 0.0 && weather_speed_mult < 1.0) ? weather_speed_mult : 1.0;
    double eff_inc = (incident_speed_mult > 0.0 && incident_speed_mult < 1.0) ? incident_speed_mult : 1.0;
    double spd = base * t_mult * eff_work * eff_wx * eff_inc;
    if (eff_wx < 1.0 || eff_inc < 1.0) return spd > 5.0 ? spd : 5.0;
    if (eff_work < 1.0) return spd > 10.0 ? spd : 10.0;
    return spd;
}

double ts_get_season_month_multiplier(int month_idx) {
    static const double mults[12] = {
        0.95, 0.90, 0.97, 1.00, 1.05, 1.08,
        1.06, 1.04, 1.05, 1.08, 1.15, 1.18
    };
    int m = ((month_idx % 12) + 12) % 12;
    return mults[m];
}

double ts_apply_rate_floor(double combined_mult) {
    return combined_mult < TS_RATE_MULTIPLIER_FLOOR ? TS_RATE_MULTIPLIER_FLOOR : combined_mult;
}

double ts_calc_dynamic_rate_per_lb_mile(
    double base_rate, double month_mult, double holiday_mult, double spot_jitter
) {
    double mult = ts_apply_rate_floor(month_mult * holiday_mult * (1.0 + spot_jitter));
    return base_rate * mult;
}

double ts_get_weather_crash_mult(ts_weather_code_t wx) {
    switch (wx) {
        case TS_WX_CLEAR:
        case TS_WX_PARTLY_CLOUDY: return 1.00;
        case TS_WX_BREEZY:        return 1.15;
        case TS_WX_LIGHT_RAIN:    return 1.50;
        case TS_WX_LIGHT_FOG:     return 1.80;
        case TS_WX_HIGH_WIND:     return 2.00;
        case TS_WX_HEAVY_RAIN:    return 2.40;
        case TS_WX_DUST_STORM:    return 3.00;
        case TS_WX_SNOW:          return 3.20;
        case TS_WX_TULE_FOG:      return 3.50;
        case TS_WX_FLASH_FLOOD:   return 4.00;
        case TS_WX_BLIZZARD:      return 4.80;
        default:                  return 1.00;
    }
}

double ts_get_edge_crash_prob_15m(
    int is_urban, ts_weather_code_t wx, double hour_of_day, int is_closed
) {
    if (is_closed) return 0.0;
    double area_mult = is_urban ? 2.50 : 1.00;
    double tod_mult = 1.00;
    if ((hour_of_day >= 7.0 && hour_of_day < 9.5) || (hour_of_day >= 16.0 && hour_of_day < 19.0)) {
        tod_mult = 1.80;
    } else if (hour_of_day >= 23.0 || hour_of_day < 5.0) {
        tod_mult = 0.45;
    }
    double p = TS_BASE_CRASH_PROB_PER_EDGE_15M * area_mult * ts_get_weather_crash_mult(wx) * tod_mult;
    return p > 0.05 ? 0.05 : p;
}

ts_closure_action_t ts_decide_closure_action(
    int on_closed_edge, int ahead_closed, int can_detour,
    double detour_eta_min, double wait_eta_min
) {
    if (on_closed_edge) return TS_CLOSURE_TRAPPED;
    if (!ahead_closed) return TS_CLOSURE_NONE;
    if (can_detour && detour_eta_min <= wait_eta_min) return TS_CLOSURE_DETOURING;
    return TS_CLOSURE_HOLDING;
}

double ts_weather_diurnal_factor(double min_of_day) {
    double m = fmod(min_of_day, 1440.0);
    if (m < 0.0) m += 1440.0;
    double h = m / 60.0;
    const double pi = 3.14159265358979323846;
    if (h >= 5.0 && h <= 15.0) {
        double x = (h - 5.0) / 10.0;
        return 0.5 - 0.5 * cos(x * pi);
    }
    double x = (h > 15.0 ? (h - 15.0) : (h + 9.0)) / 14.0;
    return 0.5 + 0.5 * cos(x * pi);
}
