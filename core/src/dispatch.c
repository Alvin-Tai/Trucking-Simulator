#include "trucking_core.h"
#include <string.h>
#include <math.h>

static double lookup_dist(const double *mat, int n, int from, int to) {
    if (from < 0 || to < 0 || from >= n || to >= n) return -1.0;
    return mat[from * n + to];
}

static void add_trip_cost(
    ts_trip_t *trip,
    double loaded_miles,
    double empty_miles,
    double revenue_override,
    double rate_per_lb_mile,
    double driver_cpm,
    double diesel_price,
    double tractor_mpg,
    ts_dispatch_result_t *res
) {
    (void)rate_per_lb_mile;
    double total_miles = loaded_miles + empty_miles;
    double driver_cost = total_miles * driver_cpm;
    double fuel_cost = (total_miles / tractor_mpg) * diesel_price;
    double profit = revenue_override - driver_cost - fuel_cost;

    trip->empty_miles = empty_miles;
    trip->loaded_miles = loaded_miles;
    trip->economics.total_actual_miles = total_miles;
    trip->economics.revenue_usd = revenue_override;
    trip->economics.driver_cost_usd = driver_cost;
    trip->economics.fuel_cost_usd = fuel_cost;
    trip->economics.estimated_profit_usd = profit;

    res->total_revenue += revenue_override;
    res->total_driver_cost += driver_cost;
    res->total_fuel_cost += fuel_cost;
    res->total_profit += profit;
}

static double order_direct_revenue(
    const ts_order_t *ord,
    const double *mat,
    int term_count,
    double rate_per_lb_mile
) {
    double d = lookup_dist(mat, term_count, ord->origin_terminal, ord->dest_terminal);
    if (d < 0.0) return 0.0;
    return ord->weight_lbs * d * rate_per_lb_mile;
}

static int assert_orders_feasible(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count
) {
    int avail_trk = 0;
    for (int k = 0; k < tractor_count; ++k) {
        if (tractors[k].status == TS_EQUIP_AVAILABLE && tractors[k].mpg > 0.0) avail_trk++;
    }
    if (avail_trk == 0) return -30;

    for (int i = 0; i < order_count; ++i) {
        const ts_order_t *ord = &orders[i];
        int pair_ok = 0;
        for (int t = 0; t < trailer_count; ++t) {
            if (trailers[t].status != TS_EQUIP_AVAILABLE) continue;
            if (trailers[t].type != ord->required_type) continue;
            if (ord->volume_cuft > trailers[t].max_volume_cuft + 1e-6) continue;
            if (ord->pallets > trailers[t].max_pallets) continue;
            for (int k = 0; k < tractor_count; ++k) {
                if (tractors[k].status != TS_EQUIP_AVAILABLE) continue;
                double max_payload = ts_effective_max_payload_lbs(&trailers[t], &tractors[k]);
                if (ord->weight_lbs <= max_payload + 1e-6) {
                    pair_ok = 1;
                    break;
                }
            }
            if (pair_ok) break;
        }
        if (!pair_ok) return -10;
    }
    return 0;
}

/* ==================== Candidate 1 & 2: Batch (Point-to-Point & Multi-Stop LTL) ==================== */

typedef struct {
    int origin_terminal;
    ts_trailer_type_t trailer_type;
    int order_indices[TS_MAX_ORDERS];
    int order_count;
    int dests[TS_MAX_STOPS];
    int dest_count;
    double total_weight;
    double total_volume;
    int total_pallets;
} ts_batch_t;

static int can_trailer_fit_batch(const ts_trailer_t *trl, const ts_tractor_t *trk, const ts_batch_t *b) {
    if (trl->status != TS_EQUIP_AVAILABLE) return 0;
    if (trl->type != b->trailer_type) return 0;
    double max_payload = ts_effective_max_payload_lbs(trl, trk);
    if (b->total_weight > max_payload + 1e-6) return 0;
    if (b->total_volume > trl->max_volume_cuft + 1e-6) return 0;
    if (b->total_pallets > trl->max_pallets) return 0;
    return 1;
}

static int build_batches(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    int allow_multi_stop,
    ts_batch_t *batches, int *out_batch_count
) {
    double max_w = 0.0, max_v = 0.0;
    int max_p = 0;
    for (int t = 0; t < trailer_count; ++t) {
        if (trailers[t].status != TS_EQUIP_AVAILABLE) continue;
        if (trailers[t].max_volume_cuft > max_v) max_v = trailers[t].max_volume_cuft;
        if (trailers[t].max_pallets > max_p) max_p = trailers[t].max_pallets;
        for (int k = 0; k < tractor_count; ++k) {
            if (tractors[k].status != TS_EQUIP_AVAILABLE) continue;
            double eff = ts_effective_max_payload_lbs(&trailers[t], &tractors[k]);
            if (eff > max_w) max_w = eff;
        }
    }

    int bcount = 0;
    for (int i = 0; i < order_count; ++i) {
        const ts_order_t *ord = &orders[i];
        int placed = 0;
        for (int bi = 0; bi < bcount; ++bi) {
            ts_batch_t *b = &batches[bi];
            if (b->origin_terminal != ord->origin_terminal) continue;
            if (b->trailer_type != ord->required_type) continue;
            if (!allow_multi_stop && b->dests[0] != ord->dest_terminal) continue;
            if (b->total_weight + ord->weight_lbs > max_w + 1e-6) continue;
            if (b->total_volume + ord->volume_cuft > max_v + 1e-6) continue;
            if (b->total_pallets + ord->pallets > max_p) continue;

            b->order_indices[b->order_count++] = i;
            b->total_weight += ord->weight_lbs;
            b->total_volume += ord->volume_cuft;
            b->total_pallets += ord->pallets;

            int seen = 0;
            for (int di = 0; di < b->dest_count; ++di) {
                if (b->dests[di] == ord->dest_terminal) { seen = 1; break; }
            }
            if (!seen && b->dest_count < TS_MAX_STOPS) {
                b->dests[b->dest_count++] = ord->dest_terminal;
            }
            placed = 1;
            break;
        }
        if (!placed) {
            if (bcount >= TS_MAX_ORDERS) return -1;
            ts_batch_t *b = &batches[bcount++];
            memset(b, 0, sizeof(*b));
            b->origin_terminal = ord->origin_terminal;
            b->trailer_type = ord->required_type;
            b->order_indices[0] = i;
            b->order_count = 1;
            b->dests[0] = ord->dest_terminal;
            b->dest_count = 1;
            b->total_weight = ord->weight_lbs;
            b->total_volume = ord->volume_cuft;
            b->total_pallets = ord->pallets;
        }
    }
    *out_batch_count = bcount;
    return 0;
}

static void permute_stops(
    const int *dests, int n, int idx, int origin,
    const double *mat, int term_count,
    int *cur_perm, int *best_perm, double *best_miles
) {
    if (idx == n) {
        double miles = 0.0;
        int cur = origin;
        for (int i = 0; i < n; ++i) {
            double d = lookup_dist(mat, term_count, cur, cur_perm[i]);
            if (d < 0.0) return;
            miles += d;
            cur = cur_perm[i];
        }
        if (miles < *best_miles) {
            *best_miles = miles;
            memcpy(best_perm, cur_perm, (size_t)n * sizeof(int));
        }
        return;
    }
    for (int i = idx; i < n; ++i) {
        int tmp = cur_perm[idx];
        cur_perm[idx] = cur_perm[i];
        cur_perm[i] = tmp;
        permute_stops(dests, n, idx + 1, origin, mat, term_count, cur_perm, best_perm, best_miles);
        tmp = cur_perm[idx];
        cur_perm[idx] = cur_perm[i];
        cur_perm[i] = tmp;
    }
}

static void order_batch_stops(const ts_batch_t *b, const double *mat, int term_count, int *out_stops) {
    if (b->dest_count <= 1) {
        if (b->dest_count == 1) out_stops[0] = b->dests[0];
        return;
    }
    if (b->dest_count <= 5) {
        int cur_perm[TS_MAX_STOPS];
        memcpy(cur_perm, b->dests, (size_t)b->dest_count * sizeof(int));
        double best_miles = 1e18;
        permute_stops(b->dests, b->dest_count, 0, b->origin_terminal, mat, term_count, cur_perm, out_stops, &best_miles);
        return;
    }
    /* Nearest neighbor fallback for > 5 stops */
    int used[TS_MAX_STOPS];
    memset(used, 0, sizeof(used));
    int cur = b->origin_terminal;
    for (int s = 0; s < b->dest_count; ++s) {
        int best_j = -1;
        double best_d = 1e18;
        for (int j = 0; j < b->dest_count; ++j) {
            if (used[j]) continue;
            double d = lookup_dist(mat, term_count, cur, b->dests[j]);
            if (d >= 0.0 && d < best_d) { best_d = d; best_j = j; }
        }
        used[best_j] = 1;
        out_stops[s] = b->dests[best_j];
        cur = b->dests[best_j];
    }
}

static int is_day_cab_range_ok(const ts_tractor_t *tractor, double total_miles, double max_miles) {
    if (!tractor || tractor->cab_type != TS_CAB_DAY_CAB) return 1;
    return (total_miles <= max_miles + 1e-6) ? 1 : 0;
}

static int plan_satisfies_cab_range(const ts_dispatch_result_t *plan, const ts_tractor_t *tractors, int tractor_count, double max_miles) {
    double trk_miles[TS_MAX_TRUCKS];
    memset(trk_miles, 0, sizeof(trk_miles));
    for (int i = 0; i < plan->trip_count; ++i) {
        int ti = -1;
        for (int k = 0; k < tractor_count; ++k) {
            if (tractors[k].id == plan->trips[i].tractor_id) { ti = k; break; }
        }
        if (ti >= 0) {
            trk_miles[ti] += plan->trips[i].empty_miles + plan->trips[i].loaded_miles;
        }
    }
    for (int k = 0; k < tractor_count; ++k) {
        if (!is_day_cab_range_ok(&tractors[k], trk_miles[k], max_miles)) return 0;
    }
    return 1;
}

static int simulate_batch_sequence(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors_in, int tractor_count,
    const ts_trailer_t *trailers_in, int trailer_count,
    const double *mat, int term_count,
    double rate, double driver_cpm, double diesel_price,
    int allow_multi_stop,
    int prefer_time,
    double avg_speed_mph,
    int service_min_per_leg,
    ts_dispatch_result_t *out
) {
    memset(out, 0, sizeof(*out));
    ts_tractor_t trk[TS_MAX_TRUCKS];
    ts_trailer_t trl[TS_MAX_TRAILERS];
    int trl_last_order_id[TS_MAX_TRAILERS];
    int trk_time[TS_MAX_TRUCKS];
    double trk_miles[TS_MAX_TRUCKS];
    memset(trk_miles, 0, sizeof(trk_miles));
    int trl_time[TS_MAX_TRAILERS];
    double speed = (avg_speed_mph > 0.0) ? avg_speed_mph : TS_DEFAULT_AVG_SPEED_MPH;
    int svc = (service_min_per_leg > 0) ? service_min_per_leg : 0;

    memcpy(trk, tractors_in, (size_t)tractor_count * sizeof(ts_tractor_t));
    memcpy(trl, trailers_in, (size_t)trailer_count * sizeof(ts_trailer_t));
    memset(trl_last_order_id, 0, sizeof(trl_last_order_id));
    for (int i = 0; i < tractor_count; ++i) {
        trk_time[i] = (trk[i].available_at_min > 0) ? trk[i].available_at_min : 0;
    }
    memset(trl_time, 0, sizeof(trl_time));

    ts_batch_t batches[TS_MAX_ORDERS];
    int bcount = 0;
    if (build_batches(orders, order_count, trk, tractor_count, trl, trailer_count, allow_multi_stop, batches, &bcount) != 0) {
        return -10;
    }

    for (int bi = 0; bi < bcount; ++bi) {
        const ts_batch_t *b = &batches[bi];
        int preview_stops[TS_MAX_STOPS];
        order_batch_stops(b, mat, term_count, preview_stops);
        double batch_loaded_miles = 0.0;
        int p_cur = b->origin_terminal;
        for (int si = 0; si < b->dest_count; ++si) {
            double ld = lookup_dist(mat, term_count, p_cur, preview_stops[si]);
            if (ld > 0.0) batch_loaded_miles += ld;
            p_cur = preview_stops[si];
        }

        int best_k = -1, best_t = -1;
        double best_score = 1e18, best_bob = 0.0, best_emp = 0.0;
        int best_arrival = 2147483647;

        for (int t = 0; t < trailer_count; ++t) {
            for (int k = 0; k < tractor_count; ++k) {
                if (trk[k].status != TS_EQUIP_AVAILABLE) continue;
                if (!can_trailer_fit_batch(&trl[t], &trk[k], b)) continue;
                double bob = lookup_dist(mat, term_count, trk[k].terminal_id, trl[t].terminal_id);
                double emp = lookup_dist(mat, term_count, trl[t].terminal_id, b->origin_terminal);
                if (bob < 0.0 || emp < 0.0) continue;
                double score = bob + emp;
                if (!is_day_cab_range_ok(&trk[k], trk_miles[k] + score + batch_loaded_miles, TS_DEFAULT_DAY_CAB_MAX_MILES)) continue;
                int has_bob = (bob > 0.0 && trk[k].terminal_id != trl[t].terminal_id);
                int bob_min = has_bob ? ((int)llround((bob / speed) * 60.0) + svc) : 0;
                int emp_start = ((trk_time[k] + bob_min) > trl_time[t]) ? (trk_time[k] + bob_min) : trl_time[t];
                int has_emp = (emp > 0.0 && trl[t].terminal_id != b->origin_terminal);
                int emp_min = has_emp ? ((int)llround((emp / speed) * 60.0) + svc) : 0;
                int arrival_min = emp_start + emp_min;

                int is_better = 0;
                if (best_k < 0) {
                    is_better = 1;
                } else if (prefer_time) {
                    if (arrival_min < best_arrival ||
                        (arrival_min == best_arrival && score < best_score - 1e-6) ||
                        (arrival_min == best_arrival && fabs(score - best_score) < 1e-6 && emp < best_emp)) {
                        is_better = 1;
                    }
                } else {
                    if (score < best_score - 1e-6 || (fabs(score - best_score) < 1e-6 && emp < best_emp)) {
                        is_better = 1;
                    }
                }
                if (is_better) {
                    best_score = score;
                    best_arrival = arrival_min;
                    best_k = k;
                    best_t = t;
                    best_bob = bob;
                    best_emp = emp;
                }
            }
        }
        if (best_k < 0 || best_t < 0) return -10;

        int was_reserved_after = (trl[best_t].terminal_id == b->origin_terminal && trl_last_order_id[best_t] > 0)
            ? trl_last_order_id[best_t]
            : 0;

        /* Bobtail leg */
        if (best_bob > 0.0 && trk[best_k].terminal_id != trl[best_t].terminal_id) {
            if (out->trip_count >= TS_MAX_TRIPS) return -50;
            ts_trip_t *trip = &out->trips[out->trip_count++];
            memset(trip, 0, sizeof(*trip));
            trip->leg_type = TS_LEG_BOBTAIL;
            trip->tractor_id = trk[best_k].id;
            trip->trailer_id = -1;
            trip->origin_terminal = trk[best_k].terminal_id;
            trip->dest_terminal = trl[best_t].terminal_id;
            add_trip_cost(trip, 0.0, best_bob, 0.0, rate, driver_cpm, diesel_price, trk[best_k].mpg, out);
            trk_time[best_k] += (int)llround((best_bob / speed) * 60.0) + svc;
            trk_miles[best_k] += best_bob;
            trk[best_k].terminal_id = trl[best_t].terminal_id;
        }

        /* Empty trailer reposition leg */
        if (best_emp > 0.0 && trl[best_t].terminal_id != b->origin_terminal) {
            if (out->trip_count >= TS_MAX_TRIPS) return -50;
            ts_trip_t *trip = &out->trips[out->trip_count++];
            memset(trip, 0, sizeof(*trip));
            trip->leg_type = TS_LEG_EMPTY;
            trip->tractor_id = trk[best_k].id;
            trip->trailer_id = trl[best_t].id;
            trip->origin_terminal = trl[best_t].terminal_id;
            trip->dest_terminal = b->origin_terminal;
            add_trip_cost(trip, 0.0, best_emp, 0.0, rate, driver_cpm, diesel_price, trk[best_k].mpg, out);
            int emp_end = ((trk_time[best_k] > trl_time[best_t]) ? trk_time[best_k] : trl_time[best_t])
                + (int)llround((best_emp / speed) * 60.0) + svc;
            trk_time[best_k] = emp_end;
            trl_time[best_t] = emp_end;
            trk_miles[best_k] += best_emp;
            trk[best_k].terminal_id = b->origin_terminal;
            trl[best_t].terminal_id = b->origin_terminal;
        }

        int is_ms = (b->dest_count > 1) ? 1 : 0;
        for (int oi = 0; oi < b->order_count; ++oi) {
            const ts_order_t *ord = &orders[b->order_indices[oi]];
            ts_allocation_t *al = &out->allocations[out->allocation_count++];
            al->order_id = ord->id;
            al->trailer_id = trl[best_t].id;
            al->origin_terminal = ord->origin_terminal;
            al->dest_terminal = ord->dest_terminal;
            al->weight_lbs = ord->weight_lbs;
            al->volume_cuft = ord->volume_cuft;
            al->pallets = ord->pallets;
            al->is_multi_stop = is_ms;
            al->is_pdp = 0;
            al->reserved_after_order_id = was_reserved_after;
        }

        int stops[TS_MAX_STOPS];
        order_batch_stops(b, mat, term_count, stops);
        int cur_term = b->origin_terminal;
        double carry_w = b->total_weight;
        double carry_v = b->total_volume;
        int carry_p = b->total_pallets;

        for (int si = 0; si < b->dest_count; ++si) {
            int stop_term = stops[si];
            double leg_d = lookup_dist(mat, term_count, cur_term, stop_term);
            if (leg_d <= 0.0) return -20;
            if (out->trip_count >= TS_MAX_TRIPS) return -50;

            ts_trip_t *trip = &out->trips[out->trip_count++];
            memset(trip, 0, sizeof(*trip));
            trip->leg_type = TS_LEG_LOADED;
            trip->is_multi_stop = is_ms;
            trip->tractor_id = trk[best_k].id;
            trip->trailer_id = trl[best_t].id;
            trip->origin_terminal = cur_term;
            trip->dest_terminal = stop_term;
            trip->weight_lbs = carry_w;
            trip->volume_cuft = carry_v;
            trip->pallets = carry_p;

            double drop_rev = 0.0;
            double drop_w = 0.0, drop_v = 0.0;
            int drop_p = 0;
            for (int oi = 0; oi < b->order_count; ++oi) {
                const ts_order_t *ord = &orders[b->order_indices[oi]];
                if (si == 0) {
                    trip->pickup_order_ids[trip->pickup_count++] = ord->id;
                }
                if (ord->dest_terminal == stop_term) {
                    trip->drop_order_ids[trip->drop_count++] = ord->id;
                    drop_rev += order_direct_revenue(ord, mat, term_count, rate);
                    drop_w += ord->weight_lbs;
                    drop_v += ord->volume_cuft;
                    drop_p += ord->pallets;
                    trl_last_order_id[best_t] = ord->id;
                }
            }

            add_trip_cost(trip, leg_d, 0.0, drop_rev, rate, driver_cpm, diesel_price, trk[best_k].mpg, out);
            int load_end = ((trk_time[best_k] > trl_time[best_t]) ? trk_time[best_k] : trl_time[best_t])
                + (int)llround((leg_d / speed) * 60.0) + svc;
            trk_time[best_k] = load_end;
            trl_time[best_t] = load_end;
            trk_miles[best_k] += leg_d;
            carry_w -= drop_w;
            carry_v -= drop_v;
            carry_p -= drop_p;
            cur_term = stop_term;
            trk[best_k].terminal_id = cur_term;
            trl[best_t].terminal_id = cur_term;
        }
    }

    out->status = TS_SOLVER_BEST_FOUND;
    return 0;
}

/* ==================== Candidate 3: Mid-Route PDP + Joint Selection ==================== */

typedef struct {
    int terminal;
    int pickup_count;
    int pickup_idx[TS_MAX_ORDERS];
    int drop_count;
    int drop_idx[TS_MAX_ORDERS];
} ts_pdp_stop_t;

typedef struct {
    int tractor_idx;
    int trailer_idx;
    int order_count;
    int order_idx[TS_MAX_ORDERS];
    int stop_count;
    ts_pdp_stop_t stops[TS_MAX_STOPS];
} ts_pdp_route_t;

static int normalize_stops(ts_pdp_stop_t *in, int in_count, ts_pdp_stop_t *out) {
    int out_n = 0;
    for (int i = 0; i < in_count; ++i) {
        if (in[i].pickup_count == 0 && in[i].drop_count == 0) continue;
        if (out_n > 0 && out[out_n - 1].terminal == in[i].terminal) {
            ts_pdp_stop_t *prev = &out[out_n - 1];
            for (int d = 0; d < in[i].drop_count; ++d) {
                prev->drop_idx[prev->drop_count++] = in[i].drop_idx[d];
            }
            for (int p = 0; p < in[i].pickup_count; ++p) {
                prev->pickup_idx[prev->pickup_count++] = in[i].pickup_idx[p];
            }
        } else {
            out[out_n++] = in[i];
        }
    }
    return out_n;
}

static int check_pdp_route_feasible(
    const ts_pdp_stop_t *stops, int stop_count,
    const ts_order_t *orders,
    const ts_trailer_t *trl,
    const ts_tractor_t *trk
) {
    double max_payload = ts_effective_max_payload_lbs(trl, trk);
    double w = 0.0, v = 0.0;
    int p = 0;
    for (int i = 0; i < stop_count; ++i) {
        for (int d = 0; d < stops[i].drop_count; ++d) {
            const ts_order_t *o = &orders[stops[i].drop_idx[d]];
            w -= o->weight_lbs;
            v -= o->volume_cuft;
            p -= o->pallets;
        }
        if (w < -1e-6 || v < -1e-6 || p < 0) return 0;
        for (int pk = 0; pk < stops[i].pickup_count; ++pk) {
            const ts_order_t *o = &orders[stops[i].pickup_idx[pk]];
            w += o->weight_lbs;
            v += o->volume_cuft;
            p += o->pallets;
        }
        if (w > max_payload + 1e-6) return 0;
        if (v > trl->max_volume_cuft + 1e-6) return 0;
        if (p > trl->max_pallets) return 0;
    }
    return 1;
}

static double pdp_route_miles(const ts_pdp_stop_t *stops, int stop_count, const double *mat, int term_count) {
    double total = 0.0;
    for (int i = 0; i < stop_count - 1; ++i) {
        double d = lookup_dist(mat, term_count, stops[i].terminal, stops[i + 1].terminal);
        if (d < 0.0) return 1e18;
        total += d;
    }
    return total;
}

static int try_insert_order_into_stops(
    const ts_pdp_stop_t *base, int base_n,
    const ts_order_t *orders, int ord_idx,
    const ts_trailer_t *trl, const ts_tractor_t *trk,
    const double *mat, int term_count,
    ts_pdp_stop_t *out_stops, int *out_n, double *out_miles
) {
    if (base_n + 2 > TS_MAX_STOPS) return 0;
    const ts_order_t *ord = &orders[ord_idx];
    double best_miles = 1e18;
    int found = 0;

    /* Try new pickup slot (0..base_n) OR merge into existing stop with same terminal */
    for (int mode = 0; mode < 2; ++mode) {
        int limit = (mode == 0) ? (base_n + 1) : base_n;
        for (int pp = 0; pp < limit; ++pp) {
            if (mode == 1 && base[pp].terminal != ord->origin_terminal) continue;

            ts_pdp_stop_t with_p[TS_MAX_STOPS];
            int m = 0;
            if (mode == 0) {
                for (int i = 0; i < pp; ++i) with_p[m++] = base[i];
                ts_pdp_stop_t ns;
                memset(&ns, 0, sizeof(ns));
                ns.terminal = ord->origin_terminal;
                ns.pickup_idx[0] = ord_idx;
                ns.pickup_count = 1;
                with_p[m++] = ns;
                for (int i = pp; i < base_n; ++i) with_p[m++] = base[i];
            } else {
                for (int i = 0; i < base_n; ++i) with_p[m++] = base[i];
                with_p[pp].pickup_idx[with_p[pp].pickup_count++] = ord_idx;
            }

            /* Try new drop slot strictly after pp */
            for (int dp = pp + 1; dp <= m; ++dp) {
                ts_pdp_stop_t cand[TS_MAX_STOPS];
                int cn = 0;
                for (int i = 0; i < dp; ++i) cand[cn++] = with_p[i];
                ts_pdp_stop_t nd;
                memset(&nd, 0, sizeof(nd));
                nd.terminal = ord->dest_terminal;
                nd.drop_idx[0] = ord_idx;
                nd.drop_count = 1;
                cand[cn++] = nd;
                for (int i = dp; i < m; ++i) cand[cn++] = with_p[i];

                ts_pdp_stop_t norm[TS_MAX_STOPS];
                int nn = normalize_stops(cand, cn, norm);
                if (check_pdp_route_feasible(norm, nn, orders, trl, trk)) {
                    double miles = pdp_route_miles(norm, nn, mat, term_count);
                    if (miles < best_miles) {
                        best_miles = miles;
                        memcpy(out_stops, norm, (size_t)nn * sizeof(ts_pdp_stop_t));
                        *out_n = nn;
                        found = 1;
                    }
                }
            }

            /* Try merging drop into existing stop strictly after pp */
            for (int dp = pp + 1; dp < m; ++dp) {
                if (with_p[dp].terminal != ord->dest_terminal) continue;
                ts_pdp_stop_t cand[TS_MAX_STOPS];
                memcpy(cand, with_p, (size_t)m * sizeof(ts_pdp_stop_t));
                cand[dp].drop_idx[cand[dp].drop_count++] = ord_idx;

                ts_pdp_stop_t norm[TS_MAX_STOPS];
                int nn = normalize_stops(cand, m, norm);
                if (check_pdp_route_feasible(norm, nn, orders, trl, trk)) {
                    double miles = pdp_route_miles(norm, nn, mat, term_count);
                    if (miles < best_miles) {
                        best_miles = miles;
                        memcpy(out_stops, norm, (size_t)nn * sizeof(ts_pdp_stop_t));
                        *out_n = nn;
                        found = 1;
                    }
                }
            }
        }
    }
    if (found) *out_miles = best_miles;
    return found;
}

static int build_pdp_candidate(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors_in, int tractor_count,
    const ts_trailer_t *trailers_in, int trailer_count,
    const double *mat, int term_count,
    double rate, double driver_cpm, double diesel_price,
    ts_dispatch_result_t *out
) {
    memset(out, 0, sizeof(*out));
    ts_tractor_t trk[TS_MAX_TRUCKS];
    ts_trailer_t trl[TS_MAX_TRAILERS];
    memcpy(trk, tractors_in, (size_t)tractor_count * sizeof(ts_tractor_t));
    memcpy(trl, trailers_in, (size_t)trailer_count * sizeof(ts_trailer_t));

    ts_pdp_route_t routes[TS_MAX_TRAILERS];
    int route_count = 0;
    int used_trl[TS_MAX_TRAILERS];
    int used_trk[TS_MAX_TRUCKS];
    memset(used_trl, 0, sizeof(used_trl));
    memset(used_trk, 0, sizeof(used_trk));

    for (int oi = 0; oi < order_count; ++oi) {
        const ts_order_t *ord = &orders[oi];

        int best_ri = -1;
        double best_delta = 1e18;
        ts_pdp_stop_t best_ins_stops[TS_MAX_STOPS];
        int best_ins_n = 0;

        for (int ri = 0; ri < route_count; ++ri) {
            const ts_trailer_t *rt = &trl[routes[ri].trailer_idx];
            const ts_tractor_t *rk = &trk[routes[ri].tractor_idx];
            if (rt->type != ord->required_type) continue;
            double cur_m = pdp_route_miles(routes[ri].stops, routes[ri].stop_count, mat, term_count);
            ts_pdp_stop_t cand_stops[TS_MAX_STOPS];
            int cand_n = 0;
            double cand_m = 0.0;
            if (try_insert_order_into_stops(
                routes[ri].stops, routes[ri].stop_count,
                orders, oi, rt, rk, mat, term_count,
                cand_stops, &cand_n, &cand_m
            )) {
                double delta = cand_m - cur_m;
                if (delta < best_delta) {
                    best_delta = delta;
                    best_ri = ri;
                    memcpy(best_ins_stops, cand_stops, (size_t)cand_n * sizeof(ts_pdp_stop_t));
                    best_ins_n = cand_n;
                }
            }
        }

        /* Joint (tractor, trailer) pair selection for opening a new route */
        int has_idle_trk = 0;
        for (int k = 0; k < tractor_count; ++k) {
            if (trk[k].status == TS_EQUIP_AVAILABLE && !used_trk[k]) { has_idle_trk = 1; break; }
        }

        int best_new_k = -1, best_new_t = -1;
        double best_new_total = 1e18;
        for (int t = 0; t < trailer_count; ++t) {
            if (trl[t].status != TS_EQUIP_AVAILABLE || used_trl[t]) continue;
            if (trl[t].type != ord->required_type) continue;
            if (ord->volume_cuft > trl[t].max_volume_cuft + 1e-6) continue;
            if (ord->pallets > trl[t].max_pallets) continue;
            double emp = lookup_dist(mat, term_count, trl[t].terminal_id, ord->origin_terminal);
            double ld = lookup_dist(mat, term_count, ord->origin_terminal, ord->dest_terminal);
            if (emp < 0.0 || ld < 0.0) continue;

            for (int k = 0; k < tractor_count; ++k) {
                if (trk[k].status != TS_EQUIP_AVAILABLE) continue;
                if (has_idle_trk && used_trk[k]) continue;
                if (ord->weight_lbs > ts_effective_max_payload_lbs(&trl[t], &trk[k]) + 1e-6) continue;
                double bob = lookup_dist(mat, term_count, trk[k].terminal_id, trl[t].terminal_id);
                if (bob < 0.0) continue;
                double tot = bob + emp + ld;
                if (tot < best_new_total) {
                    best_new_total = tot;
                    best_new_k = k;
                    best_new_t = t;
                }
            }
        }

        if (best_ri >= 0 && (best_new_t < 0 || best_delta <= best_new_total + 1e-6)) {
            memcpy(routes[best_ri].stops, best_ins_stops, (size_t)best_ins_n * sizeof(ts_pdp_stop_t));
            routes[best_ri].stop_count = best_ins_n;
            routes[best_ri].order_idx[routes[best_ri].order_count++] = oi;
        } else if (best_new_t >= 0) {
            used_trl[best_new_t] = 1;
            used_trk[best_new_k] = 1;
            ts_pdp_route_t *nr = &routes[route_count++];
            memset(nr, 0, sizeof(*nr));
            nr->tractor_idx = best_new_k;
            nr->trailer_idx = best_new_t;
            nr->order_idx[0] = oi;
            nr->order_count = 1;
            nr->stops[0].terminal = ord->origin_terminal;
            nr->stops[0].pickup_idx[0] = oi;
            nr->stops[0].pickup_count = 1;
            nr->stops[1].terminal = ord->dest_terminal;
            nr->stops[1].drop_idx[0] = oi;
            nr->stops[1].drop_count = 1;
            nr->stop_count = 2;
        } else if (best_ri >= 0) {
            memcpy(routes[best_ri].stops, best_ins_stops, (size_t)best_ins_n * sizeof(ts_pdp_stop_t));
            routes[best_ri].stop_count = best_ins_n;
            routes[best_ri].order_idx[routes[best_ri].order_count++] = oi;
        } else {
            return -10;
        }
    }

    /* Convert routes into explicit Bobtail / Empty / Loaded legs */
    for (int ri = 0; ri < route_count; ++ri) {
        const ts_pdp_route_t *r = &routes[ri];
        ts_trailer_t *rt = &trl[r->trailer_idx];
        int first_term = r->stops[0].terminal;

        int best_k = -1;
        double best_score = 1e18, best_bob = 0.0, best_emp = 0.0;
        for (int k = 0; k < tractor_count; ++k) {
            if (trk[k].status != TS_EQUIP_AVAILABLE) continue;
            if (!check_pdp_route_feasible(r->stops, r->stop_count, orders, rt, &trk[k])) continue;
            double bob = lookup_dist(mat, term_count, trk[k].terminal_id, rt->terminal_id);
            double emp = lookup_dist(mat, term_count, rt->terminal_id, first_term);
            if (bob < 0.0 || emp < 0.0) continue;
            double score = bob + emp;
            if (score < best_score) {
                best_score = score;
                best_k = k;
                best_bob = bob;
                best_emp = emp;
            }
        }
        if (best_k < 0) return -30;
        ts_tractor_t *rk = &trk[best_k];

        if (best_bob > 0.0 && rk->terminal_id != rt->terminal_id) {
            if (out->trip_count >= TS_MAX_TRIPS) return -50;
            ts_trip_t *trip = &out->trips[out->trip_count++];
            memset(trip, 0, sizeof(*trip));
            trip->leg_type = TS_LEG_BOBTAIL;
            trip->tractor_id = rk->id;
            trip->trailer_id = -1;
            trip->origin_terminal = rk->terminal_id;
            trip->dest_terminal = rt->terminal_id;
            add_trip_cost(trip, 0.0, best_bob, 0.0, rate, driver_cpm, diesel_price, rk->mpg, out);
            rk->terminal_id = rt->terminal_id;
        }

        if (best_emp > 0.0 && rt->terminal_id != first_term) {
            if (out->trip_count >= TS_MAX_TRIPS) return -50;
            ts_trip_t *trip = &out->trips[out->trip_count++];
            memset(trip, 0, sizeof(*trip));
            trip->leg_type = TS_LEG_EMPTY;
            trip->tractor_id = rk->id;
            trip->trailer_id = rt->id;
            trip->origin_terminal = rt->terminal_id;
            trip->dest_terminal = first_term;
            add_trip_cost(trip, 0.0, best_emp, 0.0, rate, driver_cpm, diesel_price, rk->mpg, out);
            rk->terminal_id = first_term;
            rt->terminal_id = first_term;
        }

        int distinct_origins = 0;
        int seen_origins[TS_MAX_ORDERS];
        for (int i = 0; i < r->order_count; ++i) {
            int orig = orders[r->order_idx[i]].origin_terminal;
            int seen = 0;
            for (int j = 0; j < distinct_origins; ++j) {
                if (seen_origins[j] == orig) { seen = 1; break; }
            }
            if (!seen) seen_origins[distinct_origins++] = orig;
        }
        int is_pdp = (distinct_origins > 1) ? 1 : 0;
        int is_ms = (r->stop_count > 2) ? 1 : 0;

        for (int i = 0; i < r->order_count; ++i) {
            const ts_order_t *ord = &orders[r->order_idx[i]];
            ts_allocation_t *al = &out->allocations[out->allocation_count++];
            al->order_id = ord->id;
            al->trailer_id = rt->id;
            al->origin_terminal = ord->origin_terminal;
            al->dest_terminal = ord->dest_terminal;
            al->weight_lbs = ord->weight_lbs;
            al->volume_cuft = ord->volume_cuft;
            al->pallets = ord->pallets;
            al->is_multi_stop = is_ms;
            al->is_pdp = is_pdp;
            al->reserved_after_order_id = 0;
        }

        double carry_w = 0.0, carry_v = 0.0;
        int carry_p = 0;
        for (int si = 0; si < r->stop_count - 1; ++si) {
            const ts_pdp_stop_t *cur = &r->stops[si];
            const ts_pdp_stop_t *nxt = &r->stops[si + 1];

            for (int d = 0; d < cur->drop_count; ++d) {
                const ts_order_t *o = &orders[cur->drop_idx[d]];
                carry_w -= o->weight_lbs;
                carry_v -= o->volume_cuft;
                carry_p -= o->pallets;
            }
            for (int p = 0; p < cur->pickup_count; ++p) {
                const ts_order_t *o = &orders[cur->pickup_idx[p]];
                carry_w += o->weight_lbs;
                carry_v += o->volume_cuft;
                carry_p += o->pallets;
            }

            double leg_d = lookup_dist(mat, term_count, cur->terminal, nxt->terminal);
            if (leg_d <= 0.0) return -20;
            if (out->trip_count >= TS_MAX_TRIPS) return -50;

            ts_trip_t *trip = &out->trips[out->trip_count++];
            memset(trip, 0, sizeof(*trip));
            trip->leg_type = (carry_w > 1e-6) ? TS_LEG_LOADED : TS_LEG_EMPTY;
            trip->is_multi_stop = is_ms;
            trip->is_pdp = is_pdp;
            trip->tractor_id = rk->id;
            trip->trailer_id = rt->id;
            trip->origin_terminal = cur->terminal;
            trip->dest_terminal = nxt->terminal;
            trip->weight_lbs = carry_w;
            trip->volume_cuft = carry_v;
            trip->pallets = carry_p;

            for (int p = 0; p < cur->pickup_count; ++p) {
                trip->pickup_order_ids[trip->pickup_count++] = orders[cur->pickup_idx[p]].id;
            }
            double drop_rev = 0.0;
            for (int d = 0; d < nxt->drop_count; ++d) {
                const ts_order_t *o = &orders[nxt->drop_idx[d]];
                trip->drop_order_ids[trip->drop_count++] = o->id;
                drop_rev += order_direct_revenue(o, mat, term_count, rate);
            }

            add_trip_cost(
                trip,
                (carry_w > 1e-6) ? leg_d : 0.0,
                (carry_w > 1e-6) ? 0.0 : leg_d,
                drop_rev,
                rate, driver_cpm, diesel_price, rk->mpg, out
            );
            rk->terminal_id = nxt->terminal;
            rt->terminal_id = nxt->terminal;
        }
    }

    out->status = TS_SOLVER_BEST_FOUND;
    return 0;
}

/* ==================== V2.0.0 Timing Annotation & Comparator ==================== */

static int find_tractor_idx_by_id(const ts_tractor_t *tractors, int count, int id) {
    for (int i = 0; i < count; i++) {
        if (tractors[i].id == id) return i;
    }
    return -1;
}

static int find_order_idx_by_id(const ts_order_t *orders, int count, int id) {
    for (int i = 0; i < count; i++) {
        if (orders[i].id == id) return i;
    }
    return -1;
}

void ts_annotate_plan_timing(
    ts_dispatch_result_t *plan,
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    double avg_speed_mph,
    int default_service_minutes
) {
    if (!plan || !orders || !tractors) return;
    double speed = (avg_speed_mph > 0.0) ? avg_speed_mph : TS_DEFAULT_AVG_SPEED_MPH;
    int service = (default_service_minutes > 0) ? default_service_minutes : 0;

    int tractor_time[TS_MAX_TRUCKS];
    for (int i = 0; i < tractor_count && i < TS_MAX_TRUCKS; i++) {
        tractor_time[i] = (tractors[i].available_at_min > 0) ? tractors[i].available_at_min : 0;
    }

    int trailer_ids[TS_MAX_TRAILERS];
    int trailer_time[TS_MAX_TRAILERS];
    int trailer_seen = 0;

    int order_delivery[TS_MAX_ORDERS];
    int order_legs[TS_MAX_ORDERS];
    for (int i = 0; i < order_count && i < TS_MAX_ORDERS; i++) {
        order_delivery[i] = -1;
        order_legs[i] = 0;
    }

    int makespan = 0;
    for (int i = 0; i < plan->trip_count; i++) {
        ts_trip_t *trip = &plan->trips[i];
        int trk_idx = find_tractor_idx_by_id(tractors, tractor_count, trip->tractor_id);
        int start_trk = (trk_idx >= 0) ? tractor_time[trk_idx] : 0;
        int start_trl = 0;
        int trl_slot = -1;

        if (trip->trailer_id >= 0) {
            for (int t = 0; t < trailer_seen; t++) {
                if (trailer_ids[t] == trip->trailer_id) {
                    trl_slot = t;
                    break;
                }
            }
            if (trl_slot < 0 && trailer_seen < TS_MAX_TRAILERS) {
                trl_slot = trailer_seen++;
                trailer_ids[trl_slot] = trip->trailer_id;
                trailer_time[trl_slot] = 0;
            }
            if (trl_slot >= 0) start_trl = trailer_time[trl_slot];
        }

        int start_min = (start_trk > start_trl) ? start_trk : start_trl;
        double miles = trip->empty_miles + trip->loaded_miles;
        int drive_min = (int)llround((miles / speed) * 60.0);
        int end_min = start_min + drive_min + service;

        trip->leg_index = i;
        trip->drive_min = drive_min;
        trip->service_min = service;
        trip->start_min = start_min;
        trip->end_min = end_min;

        if (trk_idx >= 0) tractor_time[trk_idx] = end_min;
        if (trl_slot >= 0) trailer_time[trl_slot] = end_min;
        if (end_min > makespan) makespan = end_min;

        for (int p = 0; p < trip->pickup_count; p++) {
            int oi = find_order_idx_by_id(orders, order_count, trip->pickup_order_ids[p]);
            if (oi >= 0) order_legs[oi]++;
        }
        for (int d = 0; d < trip->drop_count; d++) {
            int oi = find_order_idx_by_id(orders, order_count, trip->drop_order_ids[d]);
            if (oi >= 0) {
                order_delivery[oi] = end_min;
                if (order_legs[oi] == 0) order_legs[oi] = 1;
            }
        }
    }

    int late_count = 0;
    int total_late = 0;
    plan->order_schedule_count = 0;

    for (int i = 0; i < order_count && i < TS_MAX_ORDERS; i++) {
        double due_h = (orders[i].due_in_hours > 0.0) ? orders[i].due_in_hours : TS_DEFAULT_DUE_HOURS;
        int deadline_min = (int)llround(due_h * 60.0);
        int delivery_min = order_delivery[i];
        int slack_min = (delivery_min >= 0) ? (deadline_min - delivery_min) : 0;
        int late_min = (delivery_min >= 0 && delivery_min > deadline_min) ? (delivery_min - deadline_min) : 0;
        int on_time = (delivery_min >= 0 && delivery_min <= deadline_min) ? 1 : 0;
        if (delivery_min >= 0 && !on_time) {
            late_count++;
            total_late += late_min;
        }
        ts_order_schedule_t *os = &plan->order_schedules[plan->order_schedule_count++];
        os->order_id = orders[i].id;
        os->deadline_min = deadline_min;
        os->delivery_min = delivery_min;
        os->slack_min = slack_min;
        os->late_min = late_min;
        os->on_time = on_time;
        os->leg_count = order_legs[i];
    }

    plan->avg_speed_mph_used = speed;
    plan->makespan_min = makespan;
    plan->late_order_count = late_count;
    plan->total_late_min = total_late;
    plan->all_on_time = (late_count == 0) ? 1 : 0;
}

/* V3.0.0 Economic-first comparator (Plan A): profit DESC -> late_order_count ASC -> total_late_min ASC -> return_bobtail_miles ASC */
int ts_compare_plans(const ts_dispatch_result_t *a, const ts_dispatch_result_t *b) {
    if (a->total_profit > b->total_profit + 1e-6) return -1;
    if (b->total_profit > a->total_profit + 1e-6) return 1;
    if (a->late_order_count != b->late_order_count) {
        return (a->late_order_count < b->late_order_count) ? -1 : 1;
    }
    if (a->total_late_min != b->total_late_min) {
        return (a->total_late_min < b->total_late_min) ? -1 : 1;
    }
    if (a->day_cab_return_bobtail_miles < b->day_cab_return_bobtail_miles - 1e-6) return -1;
    if (b->day_cab_return_bobtail_miles < a->day_cab_return_bobtail_miles - 1e-6) return 1;
    return 0;
}

/* ==================== Public Dispatch Entry Point ==================== */

int ts_run_dispatch_timed(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    const double *distance_matrix, int terminal_count,
    double rate_per_lb_mile, double driver_cpm, double diesel_price,
    double avg_speed_mph, int default_service_minutes,
    int max_iterations,
    ts_dispatch_result_t *out_result
) {
    if (!orders || !tractors || !trailers || !distance_matrix || !out_result) return -1;
    if (order_count <= 0 || order_count > TS_MAX_ORDERS) return -2;
    if (tractor_count <= 0 || tractor_count > TS_MAX_TRUCKS) return -3;
    if (trailer_count <= 0 || trailer_count > TS_MAX_TRAILERS) return -4;

    int frc = assert_orders_feasible(orders, order_count, tractors, tractor_count, trailers, trailer_count);
    if (frc != 0) return frc;

    int has_best = 0;
    ts_dispatch_result_t best;
    ts_dispatch_result_t cand;
    int iters = 0;

    /* 1-2. Point-to-Point & Multi-Stop LTL (Distance-Greedy + Parallel Time-Aware) */
    for (int ms = 0; ms <= 1; ++ms) {
        for (int prefer_time = 0; prefer_time <= 1; ++prefer_time) {
            if (simulate_batch_sequence(
                orders, order_count, tractors, tractor_count, trailers, trailer_count,
                distance_matrix, terminal_count, rate_per_lb_mile, driver_cpm, diesel_price,
                ms, prefer_time, avg_speed_mph, default_service_minutes, &cand
            ) == 0) {
                ts_annotate_plan_timing(&cand, orders, order_count, tractors, tractor_count, avg_speed_mph, default_service_minutes);
                cand.day_cab_max_miles_used = TS_DEFAULT_DAY_CAB_MAX_MILES;
                cand.range_feasible = plan_satisfies_cab_range(&cand, tractors, tractor_count, TS_DEFAULT_DAY_CAB_MAX_MILES);
                iters++;
                if (cand.range_feasible && (!has_best || ts_compare_plans(&cand, &best) < 0)) {
                    best = cand;
                    has_best = 1;
                }
            }
        }
    }

    /* 3. Mid-Route PDP + Joint Tractor-Trailer Selection */
    if (build_pdp_candidate(
        orders, order_count, tractors, tractor_count, trailers, trailer_count,
        distance_matrix, terminal_count, rate_per_lb_mile, driver_cpm, diesel_price,
        &cand
    ) == 0) {
        ts_annotate_plan_timing(&cand, orders, order_count, tractors, tractor_count, avg_speed_mph, default_service_minutes);
        cand.day_cab_max_miles_used = TS_DEFAULT_DAY_CAB_MAX_MILES;
        cand.range_feasible = plan_satisfies_cab_range(&cand, tractors, tractor_count, TS_DEFAULT_DAY_CAB_MAX_MILES);
        iters++;
        if (cand.range_feasible && (!has_best || ts_compare_plans(&cand, &best) < 0)) {
            best = cand;
            has_best = 1;
        }
    }

    (void)max_iterations;
    if (!has_best) return -30;

    best.iterations = iters;
    if (best.late_order_count > 0) {
        best.status = TS_SOLVER_BEST_FOUND_LATE;
    } else {
        best.status = (order_count == 1) ? TS_SOLVER_OPTIMAL : TS_SOLVER_BEST_FOUND;
    }
    *out_result = best;
    return 0;
}

int ts_run_dispatch(
    const ts_order_t *orders, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    const double *distance_matrix, int terminal_count,
    double rate_per_lb_mile, double driver_cpm, double diesel_price,
    int max_iterations,
    ts_dispatch_result_t *out_result
) {
    return ts_run_dispatch_timed(
        orders, order_count, tractors, tractor_count, trailers, trailer_count,
        distance_matrix, terminal_count, rate_per_lb_mile, driver_cpm, diesel_price,
        TS_DEFAULT_AVG_SPEED_MPH, 0, max_iterations, out_result
    );
}

/* V2.2.0 dock service, pre-load drop-and-hook, late penalty & physical feasibility helpers */
int ts_calc_dock_minutes(int pallets, int base_dock_minutes, int minutes_per_pallet) {
    if (pallets <= 0) return 0;
    int base = base_dock_minutes > 0 ? base_dock_minutes : 0;
    int per = minutes_per_pallet > 0 ? minutes_per_pallet : 0;
    return base + pallets * per;
}

int ts_compute_preload_depart_min(
    int tractor_ready_min, int trailer_ready_min,
    int load_min, int drop_hook_min,
    int *out_preloaded, int *out_drop_hook_used
) {
    int preloaded = 0;
    int hook_used = 0;
    int depart = 0;
    if (load_min > 0 && trailer_ready_min < tractor_ready_min) {
        preloaded = 1;
        int load_done = trailer_ready_min + load_min;
        if (tractor_ready_min >= load_done) {
            hook_used = drop_hook_min > 0 ? drop_hook_min : 0;
            depart = tractor_ready_min + hook_used;
        } else {
            depart = load_done;
        }
    } else {
        int ready = tractor_ready_min > trailer_ready_min ? tractor_ready_min : trailer_ready_min;
        depart = ready + (load_min > 0 ? load_min : 0);
    }
    if (out_preloaded) *out_preloaded = preloaded;
    if (out_drop_hook_used) *out_drop_hook_used = hook_used;
    return depart;
}

double ts_compute_late_penalty_usd(int late_order_count, double penalty_per_order) {
    if (late_order_count <= 0 || penalty_per_order <= 0.0) return 0.0;
    return round((double)late_order_count * penalty_per_order * 100.0) / 100.0;
}

int ts_order_is_physically_infeasible(
    double direct_miles, double avg_speed_mph,
    int pallets, int base_dock_minutes, int minutes_per_pallet,
    int deadline_min, int *out_min_physical_min
) {
    double speed = avg_speed_mph > 0.0 ? avg_speed_mph : 45.0;
    int drive_min = (int)llround((direct_miles / speed) * 60.0);
    int load_min = ts_calc_dock_minutes(pallets, base_dock_minutes, minutes_per_pallet);
    int unload_min = ts_calc_dock_minutes(pallets, base_dock_minutes, minutes_per_pallet);
    int min_phys = load_min + drive_min + unload_min;
    if (out_min_physical_min) *out_min_physical_min = min_phys;
    return deadline_min < min_phys ? 1 : 0;
}

/* V2.4.0 two-tier Day Cab hotel fee helper */
double ts_calc_day_cab_hotel_fee_usd(
    int is_day_cab, double total_miles,
    double soft_max_miles, double hard_max_miles,
    double hotel_fee_usd
) {
    if (!is_day_cab || hotel_fee_usd <= 0.0) return 0.0;
    if (total_miles > soft_max_miles + 1e-6 && total_miles <= hard_max_miles + 1e-6) {
        return round(hotel_fee_usd * 100.0) / 100.0;
    }
    return 0.0;
}

/* V2.6.0–V3.4.0 synced helpers */
int ts_is_dedicated_order(const ts_order_t *order) {
    if (!order) return 0;
    return (order->required_type == TS_TRAILER_TANKER || order->dedicated_only) ? 1 : 0;
}

int ts_calc_liquid_pump_minutes(double volume_gal, double pump_rate_gpm) {
    if (volume_gal <= 0.0) return 0;
    double gpm = pump_rate_gpm > 0.0 ? pump_rate_gpm : TS_DEFAULT_LIQUID_PUMP_GPM;
    return (int)llround(volume_gal / gpm);
}

double ts_calc_manual_reposition_recovery_cost_usd(
    int is_day_cab, double return_miles,
    double short_recovery_miles, double short_recovery_rate_usd_per_mile,
    double hotel_fee_usd, int *out_type
) {
    if (!is_day_cab || return_miles <= 1e-6) {
        if (out_type) *out_type = 0;
        return 0.0;
    }
    double fee = hotel_fee_usd > 0.0 ? hotel_fee_usd : 0.0;
    double threshold = short_recovery_miles >= 0.0 ? short_recovery_miles : TS_DEFAULT_SHORT_RECOVERY_MILES;
    if (return_miles <= threshold + 1e-6) {
        double rate = short_recovery_rate_usd_per_mile >= 0.0 ? short_recovery_rate_usd_per_mile : TS_DEFAULT_SHORT_RECOVERY_RATE;
        double rec = round(return_miles * rate * 100.0) / 100.0;
        if (fee > 0.0 && rec > fee) rec = fee;
        if (out_type) *out_type = 1;
        return rec;
    }
    if (out_type) *out_type = 2;
    return round(fee * 100.0) / 100.0;
}

/* V3.5.0–V4.7.0 synced core helpers */
double ts_calc_reefer_fuel_cost_usd(
    ts_temp_mode_t temp_mode, double total_hours,
    double unit_burn_gph, double ambient_burn_gph,
    double reefer_diesel_price
) {
    if (temp_mode == TS_TEMP_NONE || total_hours <= 0.0 || reefer_diesel_price <= 0.0) {
        return 0.0;
    }
    double burn_gph = (temp_mode == TS_TEMP_AMBIENT)
        ? (ambient_burn_gph >= 0.0 ? ambient_burn_gph : TS_DEFAULT_REEFER_AMBIENT_BURN_GPH)
        : (unit_burn_gph >= 0.0 ? unit_burn_gph : 0.8);
    return round(total_hours * burn_gph * reefer_diesel_price * 100.0) / 100.0;
}

double ts_calc_tru_hours_for_leg(
    ts_temp_mode_t temp_mode,
    int drive_min, int load_dock_min, int unload_dock_min
) {
    int total_min = (drive_min > 0 ? drive_min : 0)
        + (load_dock_min > 0 ? load_dock_min : 0)
        + (unload_dock_min > 0 ? unload_dock_min : 0);
    if (total_min <= 0) return 0.0;
    double factor = (temp_mode == TS_TEMP_AMBIENT) ? 0.25 : 1.0;
    return round(((double)total_min / 60.0) * factor * 100.0) / 100.0;
}

int ts_calc_pre_trip_window(int ready_min, int pre_trip_minutes, int *out_start_min, int *out_end_min) {
    int start = ready_min > 0 ? ready_min : 0;
    int dur = pre_trip_minutes > 0 ? pre_trip_minutes : 0;
    int end = start + dur;
    if (out_start_min) *out_start_min = start;
    if (out_end_min) *out_end_min = end;
    return end;
}

int ts_calc_post_trip_window(int final_end_min, int post_trip_minutes, int *out_start_min, int *out_end_min) {
    int start = final_end_min > 0 ? final_end_min : 0;
    int dur = post_trip_minutes > 0 ? post_trip_minutes : 0;
    int end = start + dur;
    if (out_start_min) *out_start_min = start;
    if (out_end_min) *out_end_min = end;
    return end;
}

int ts_calc_pickup_wait_min(int arrive_or_ready_min, int earliest_pickup_min) {
    if (earliest_pickup_min <= 0 || arrive_or_ready_min >= earliest_pickup_min) return 0;
    return earliest_pickup_min - arrive_or_ready_min;
}

int ts_calc_load_dock_minutes_single_bol(
    int pallets, int base_dock_minutes, int minutes_per_pallet, int same_terminal_after_unload
) {
    int base = (same_terminal_after_unload || base_dock_minutes <= 0) ? 0 : base_dock_minutes;
    int per_plt = minutes_per_pallet > 0 ? minutes_per_pallet : 0;
    int plt = pallets > 0 ? pallets : 0;
    return base + plt * per_plt;
}

void ts_accumulate_odometer_and_tru(
    ts_tractor_t *tractor, ts_trailer_t *trailer,
    double empty_miles, double loaded_miles,
    int is_loaded_reefer, ts_temp_mode_t temp_mode,
    int drive_min, int load_dock_min, int unload_dock_min
) {
    double miles = (empty_miles > 0.0 ? empty_miles : 0.0) + (loaded_miles > 0.0 ? loaded_miles : 0.0);
    if (tractor && miles > 0.0) {
        tractor->odometer_miles = round((tractor->odometer_miles + miles) * 100.0) / 100.0;
    }
    if (trailer) {
        if (miles > 0.0) {
            trailer->odometer_miles = round((trailer->odometer_miles + miles) * 100.0) / 100.0;
        }
        if (is_loaded_reefer && trailer->type == TS_TRAILER_REEFER) {
            double hrs = ts_calc_tru_hours_for_leg(temp_mode, drive_min, load_dock_min, unload_dock_min);
            if (hrs > 0.0) {
                trailer->reefer_engine_hours = round((trailer->reefer_engine_hours + hrs) * 100.0) / 100.0;
            }
        }
    }
}

static void gen_batch_perms_rec(int *arr, int n, int idx, int out_orders[][TS_MAX_ORDERS], int max_out, int *out_count) {
    if (*out_count >= max_out) return;
    if (idx == n) {
        memcpy(out_orders[*out_count], arr, (size_t)n * sizeof(int));
        (*out_count)++;
        return;
    }
    for (int i = idx; i < n; i++) {
        int tmp = arr[idx]; arr[idx] = arr[i]; arr[i] = tmp;
        gen_batch_perms_rec(arr, n, idx + 1, out_orders, max_out, out_count);
        tmp = arr[idx]; arr[idx] = arr[i]; arr[i] = tmp;
    }
}

int ts_generate_batch_orderings(int n, int out_orders[][TS_MAX_ORDERS], int max_out) {
    if (n <= 0 || n > TS_MAX_ORDERS || !out_orders || max_out <= 0) return 0;
    int arr[TS_MAX_ORDERS];
    for (int i = 0; i < n; i++) arr[i] = i;
    int count = 0;
    if (n <= 4) {
        gen_batch_perms_rec(arr, n, 0, out_orders, max_out, &count);
        return count;
    }
    /* Forward + reverse for n > 4 */
    memcpy(out_orders[count++], arr, (size_t)n * sizeof(int));
    if (count < max_out) {
        for (int i = 0; i < n; i++) out_orders[count][i] = n - 1 - i;
        count++;
    }
    return count;
}

static const int TS_MONTH_DAYS[12] = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };

void ts_calendar_from_abs_day(int abs_day, int *out_month_idx, int *out_day_of_month, int *out_weekday_idx) {
    int d = abs_day > 0 ? abs_day : 0;
    int doy = d % 365;
    int m = 0;
    while (m < 11 && doy >= TS_MONTH_DAYS[m]) {
        doy -= TS_MONTH_DAYS[m];
        m++;
    }
    if (out_month_idx) *out_month_idx = m;
    if (out_day_of_month) *out_day_of_month = doy + 1;
    if (out_weekday_idx) *out_weekday_idx = d % 7;
}

int ts_next_month_delta_minutes(int sim_time_min) {
    int raw = sim_time_min > 0 ? sim_time_min : 0;
    int abs_day = raw / 1440;
    int rem_min = raw % 1440;
    int year_idx = abs_day / 365;
    int month_idx = 0, dom = 1;
    ts_calendar_from_abs_day(abs_day, &month_idx, &dom, NULL);
    int next_month = (month_idx + 1) % 12;
    int target_year = year_idx + (month_idx == 11 ? 1 : 0);
    int target_dom = dom < TS_MONTH_DAYS[next_month] ? dom : TS_MONTH_DAYS[next_month];
    int target_doy = target_dom - 1;
    for (int m = 0; m < next_month; m++) target_doy += TS_MONTH_DAYS[m];
    int target_min = (target_year * 365 + target_doy) * 1440 + rem_min;
    return target_min > raw ? (target_min - raw) : 0;
}
