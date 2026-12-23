#include "trucking_core.h"
#include <stddef.h>

double ts_effective_max_payload_lbs(const ts_trailer_t *trailer, const ts_tractor_t *tractor) {
    if (!trailer) return 0.0;
    double cap = trailer->max_payload_lbs;
    if (tractor && tractor->curb_weight_lbs > 0.0 && trailer->empty_weight_lbs > 0.0) {
        double max_gcwr = (tractor->gcwr_lbs > 0.0 && tractor->gcwr_lbs < TS_FEDERAL_MAX_GCWR_LBS)
            ? tractor->gcwr_lbs
            : TS_FEDERAL_MAX_GCWR_LBS;
        double legal_cargo = max_gcwr - tractor->curb_weight_lbs - trailer->empty_weight_lbs;
        if (legal_cargo < cap) {
            cap = legal_cargo;
        }
    }
    return cap > 0.0 ? cap : 0.0;
}

int ts_can_load_order_with_tractor(
    const ts_tractor_t *tractor,
    const ts_trailer_t *trailer,
    const ts_order_t *order
) {
    if (!trailer || !order) return 0;
    if (trailer->status != TS_EQUIP_AVAILABLE) return 0;
    if (trailer->terminal_id != order->origin_terminal) return 0;
    if (trailer->type != order->required_type) return 0;
    double max_payload = ts_effective_max_payload_lbs(trailer, tractor);
    if (trailer->used_weight_lbs + order->weight_lbs > max_payload + 1e-6) return 0;
    if (trailer->used_volume_cuft + order->volume_cuft > trailer->max_volume_cuft + 1e-6) return 0;
    if (trailer->used_pallets + order->pallets > trailer->max_pallets) return 0;
    return 1;
}

int ts_can_load_order(const ts_trailer_t *trailer, const ts_order_t *order) {
    return ts_can_load_order_with_tractor(NULL, trailer, order);
}

int ts_allocate_orders(
    const ts_order_t *orders, int order_count,
    ts_trailer_t *trailers, int trailer_count,
    ts_allocation_t *out_allocs, int *out_alloc_count
) {
    if (!orders || !trailers || !out_allocs || !out_alloc_count) return -1;
    if (order_count < 0 || trailer_count < 0) return -2;

    int allocated = 0;
    for (int i = 0; i < order_count; ++i) {
        const ts_order_t *ord = &orders[i];
        int placed = 0;

        /* First pass: prefer already-loaded trailer heading to same destination (consolidation) */
        for (int t = 0; t < trailer_count; ++t) {
            if (!ts_can_load_order(&trailers[t], ord)) continue;
            int same_dest = 0;
            for (int a = 0; a < allocated; ++a) {
                if (out_allocs[a].trailer_id == trailers[t].id &&
                    out_allocs[a].dest_terminal == ord->dest_terminal) {
                    same_dest = 1;
                    break;
                }
            }
            if (!same_dest) continue;

            trailers[t].used_weight_lbs += ord->weight_lbs;
            trailers[t].used_volume_cuft += ord->volume_cuft;
            trailers[t].used_pallets += ord->pallets;

            out_allocs[allocated].order_id = ord->id;
            out_allocs[allocated].trailer_id = trailers[t].id;
            out_allocs[allocated].origin_terminal = ord->origin_terminal;
            out_allocs[allocated].dest_terminal = ord->dest_terminal;
            out_allocs[allocated].weight_lbs = ord->weight_lbs;
            out_allocs[allocated].volume_cuft = ord->volume_cuft;
            out_allocs[allocated].pallets = ord->pallets;
            out_allocs[allocated].is_multi_stop = 0;
            out_allocs[allocated].is_pdp = 0;
            out_allocs[allocated].reserved_after_order_id = 0;
            allocated++;
            placed = 1;
            break;
        }

        /* Second pass: any empty available trailer at origin */
        if (!placed) {
            for (int t = 0; t < trailer_count; ++t) {
                if (trailers[t].used_weight_lbs > 1e-6) continue;
                if (!ts_can_load_order(&trailers[t], ord)) continue;

                trailers[t].used_weight_lbs += ord->weight_lbs;
                trailers[t].used_volume_cuft += ord->volume_cuft;
                trailers[t].used_pallets += ord->pallets;

                out_allocs[allocated].order_id = ord->id;
                out_allocs[allocated].trailer_id = trailers[t].id;
                out_allocs[allocated].origin_terminal = ord->origin_terminal;
                out_allocs[allocated].dest_terminal = ord->dest_terminal;
                out_allocs[allocated].weight_lbs = ord->weight_lbs;
                out_allocs[allocated].volume_cuft = ord->volume_cuft;
                out_allocs[allocated].pallets = ord->pallets;
                out_allocs[allocated].is_multi_stop = 0;
                out_allocs[allocated].is_pdp = 0;
                out_allocs[allocated].reserved_after_order_id = 0;
                allocated++;
                placed = 1;
                break;
            }
        }

        if (!placed) {
            *out_alloc_count = allocated;
            return -10;
        }
    }

    *out_alloc_count = allocated;
    return 0;
}
