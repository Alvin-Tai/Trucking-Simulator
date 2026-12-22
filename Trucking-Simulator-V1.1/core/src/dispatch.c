#include "trucking_core.h"
#include <string.h>

static double lookup_dist(const double *mat, int n, int from, int to) {
    if (from < 0 || to < 0 || from >= n || to >= n) return -1.0;
    return mat[from * n + to];
}

static int evaluate_sequence(
    const ts_order_t *orders, const int *order_seq, int order_count,
    const ts_tractor_t *tractors, int tractor_count,
    const ts_trailer_t *trailers, int trailer_count,
    const double *distance_matrix, int terminal_count,
    double rate_per_lb_mile, double driver_cpm, double diesel_price,
    ts_dispatch_result_t *out
) {
    memset(out, 0, sizeof(*out));
    ts_tractor_t trk[TS_MAX_TRUCKS];
    ts_trailer_t trl[TS_MAX_TRAILERS];
    ts_order_t ordered[TS_MAX_ORDERS];

    if (tractor_count > TS_MAX_TRUCKS || trailer_count > TS_MAX_TRAILERS || order_count > TS_MAX_ORDERS) {
        return -1;
    }

    memcpy(trk, tractors, (size_t)tractor_count * sizeof(ts_tractor_t));
    memcpy(trl, trailers, (size_t)trailer_count * sizeof(ts_trailer_t));
    for (int i = 0; i < order_count; ++i) {
        ordered[i] = orders[order_seq[i]];
    }

    int alloc_count = 0;
    int alloc_rc = ts_allocate_orders(ordered, order_count, trl, trailer_count, out->allocations, &alloc_count);
    out->allocation_count = alloc_count;
    if (alloc_rc != 0) {
        return alloc_rc;
    }

    /* Group allocations by trailer_id and dispatch each loaded trailer once */
    int dispatched_trailer[TS_MAX_TRAILERS];
    memset(dispatched_trailer, 0, sizeof(dispatched_trailer));

    for (int t = 0; t < trailer_count; ++t) {
        double total_weight = 0.0;
        int origin = -1;
        int dest = -1;

        for (int a = 0; a < alloc_count; ++a) {
            if (out->allocations[a].trailer_id == trl[t].id) {
                total_weight += out->allocations[a].weight_lbs;
                origin = out->allocations[a].origin_terminal;
                dest = out->allocations[a].dest_terminal;
            }
        }
        if (total_weight <= 0.0 || origin < 0 || dest < 0) continue;

        double loaded_dist = lookup_dist(distance_matrix, terminal_count, origin, dest);
        if (loaded_dist <= 0.0) {
            return -20; /* Missing verified highway distance: NEVER substitute straight-line */
        }

        /* Greedy pick nearest available tractor */
        int best_trk = -1;
        double best_empty = 1e18;
        for (int k = 0; k < tractor_count; ++k) {
            if (trk[k].status != TS_EQUIP_AVAILABLE) continue;
            double empty_d = lookup_dist(distance_matrix, terminal_count, trk[k].terminal_id, origin);
            if (empty_d < 0.0) continue;
            if (empty_d < best_empty) {
                best_empty = empty_d;
                best_trk = k;
            }
        }
        if (best_trk < 0) {
            return -30; /* No available tractor */
        }

        ts_trip_cost_input_t cin;
        cin.weight_lbs = total_weight;
        cin.loaded_miles = loaded_dist;
        cin.empty_miles = best_empty;
        cin.rate_per_lb_mile = rate_per_lb_mile;
        cin.driver_cpm = driver_cpm;
        cin.diesel_price = diesel_price;
        cin.tractor_mpg = trk[best_trk].mpg;

        ts_trip_cost_result_t cres;
        if (ts_calculate_trip_cost(&cin, &cres) != 0) return -40;

        ts_trip_t *trip = &out->trips[out->trip_count++];
        trip->tractor_id = trk[best_trk].id;
        trip->trailer_id = trl[t].id;
        trip->origin_terminal = origin;
        trip->dest_terminal = dest;
        trip->empty_miles = best_empty;
        trip->loaded_miles = loaded_dist;
        trip->weight_lbs = total_weight;
        trip->economics = cres;

        out->total_revenue += cres.revenue_usd;
        out->total_driver_cost += cres.driver_cost_usd;
        out->total_fuel_cost += cres.fuel_cost_usd;
        out->total_profit += cres.estimated_profit_usd;

        /* Update equipment positions after completing the trip */
        trk[best_trk].terminal_id = dest;
        trl[t].terminal_id = dest;
        trl[t].used_weight_lbs = 0.0;
        trl[t].used_volume_cuft = 0.0;
        trl[t].used_pallets = 0;
        dispatched_trailer[t] = 1;
    }

    out->status = TS_SOLVER_FEASIBLE;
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
    if (!orders || !tractors || !trailers || !distance_matrix || !out_result) return -1;
    if (order_count <= 0) return -2;

    int seq[TS_MAX_ORDERS];
    for (int i = 0; i < order_count; ++i) seq[i] = i;

    ts_dispatch_result_t best;
    int rc = evaluate_sequence(
        orders, seq, order_count, tractors, tractor_count, trailers, trailer_count,
        distance_matrix, terminal_count, rate_per_lb_mile, driver_cpm, diesel_price, &best
    );
    if (rc != 0) return rc;

    best.status = TS_SOLVER_FEASIBLE;
    best.iterations = 1;

    /* Local Search: pairwise order swaps under iteration budget */
    int improved = 0;
    int iter = 1;
    for (int i = 0; i < order_count && iter < max_iterations; ++i) {
        for (int j = i + 1; j < order_count && iter < max_iterations; ++j) {
            int tmp = seq[i];
            seq[i] = seq[j];
            seq[j] = tmp;

            ts_dispatch_result_t cand;
            int crc = evaluate_sequence(
                orders, seq, order_count, tractors, tractor_count, trailers, trailer_count,
                distance_matrix, terminal_count, rate_per_lb_mile, driver_cpm, diesel_price, &cand
            );
            iter++;
            if (crc == 0 && cand.total_profit > best.total_profit + 1e-6) {
                best = cand;
                best.status = TS_SOLVER_BEST_FOUND;
                improved = 1;
            } else {
                tmp = seq[i];
                seq[i] = seq[j];
                seq[j] = tmp;
            }
        }
    }

    /* Only declare Optimal for trivial single-order search; otherwise Feasible / Best Found */
    if (order_count == 1) {
        best.status = TS_SOLVER_OPTIMAL;
    } else if (improved) {
        best.status = TS_SOLVER_BEST_FOUND;
    }
    best.iterations = iter;
    *out_result = best;
    return 0;
}
