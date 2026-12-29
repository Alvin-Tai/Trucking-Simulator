#!/usr/bin/env python3
"""
Builds the offline California major highway directed graph (V5.0.0).
Subdivides major CA Interstate, US, and State freight corridors into ~15 mi
bidirectional directed segments (NB/SB or EB/WB) with real waypoints, area types,
terminal connectors to each city's largest logistics hub, and interstate border nodes.
"""
import json
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROADS_DIR = os.path.join(ROOT, "data", "roads")
STATES_DIR = os.path.join(ROADS_DIR, "states")
REST_DIR = os.path.join(ROADS_DIR, "rest_areas")
os.makedirs(STATES_DIR, exist_ok=True)
os.makedirs(REST_DIR, exist_ok=True)

TARGET_SEG_MI = 15.0
ROAD_FACTOR = 1.12  # conservative polyline-to-actual-highway factor

def haversine_mi(lat1, lng1, lat2, lng2):
    r = 3958.7613
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))

# Major California junction/anchor nodes (real coordinates)
NODES = {
    # Interstate Borders (for zero-change future multi-state expansion)
    "BORDER_CA_OR_I5":  (41.9990, -122.5820, "OR Border (I-5 / Hilt)"),
    "BORDER_CA_NV_I80": (39.5000, -120.0040, "NV Border (I-80 / Floriston)"),
    "BORDER_CA_NV_I15": (35.6110, -115.3880, "NV Border (I-15 / Primm)"),
    "BORDER_CA_AZ_I40": (34.71720, -114.48761, "AZ Border (I-40 / Topock)"),
    "BORDER_CA_AZ_I10": (33.6060, -114.5270, "AZ Border (I-10 / Blythe)"),
    "BORDER_CA_AZ_I8":  (32.7280, -114.6140, "AZ Border (I-8 / Yuma)"),

    # Northern CA & Sacramento Region
    "CA_I5_REDDING":    (40.5865, -122.3560, "I-5 / Redding"),
    "CA_I5_REDBLUFF":   (40.1785, -122.2150, "I-5 / SR-99 Jct (Red Bluff)"),
    "CA_I5_DUNNIGAN":   (38.8870, -121.9700, "I-5 / I-505 Jct (Dunnigan)"),
    "CA_I5_I80_SAC":    (38.6020, -121.5290, "I-5 / I-80 Jct (Sacramento)"),
    "CA_I80_I505_VAC":  (38.3740, -121.9460, "I-80 / I-505 Jct (Vacaville)"),
    "CA_I80_I680_FF":   (38.2210, -122.1380, "I-80 / I-680 Jct (Fairfield)"),
    "CA_I80_WSAC":      (38.5830, -121.5560, "I-80 / West Sacramento"),
    "CA_I80_TRUCKEE":   (39.3320, -120.1830, "I-80 / Truckee"),
    "CA_US50_SAC":      (38.5670, -121.5000, "I-80/US-50 / SR-99 Jct (Sacramento)"),

    # Bay Area
    "CA_I80_I880_OAK":  (37.8260, -122.2990, "I-80 / I-880 Maze (Oakland)"),
    "CA_I80_SF_BRIDGE": (37.7830, -122.4040, "I-80 / US-101 Jct (San Francisco)"),
    "CA_US101_SSF":     (37.6540, -122.4010, "US-101 / South San Francisco"),
    "CA_I280_SF":       (37.7340, -122.4060, "I-280 / US-101 (San Francisco)"),
    "CA_I280_I880_SJ":  (37.3190, -121.9460, "I-280 / I-880 Jct (San Jose)"),
    "CA_US101_I880_SJ": (37.3690, -121.9080, "US-101 / I-880 Jct (San Jose)"),
    "CA_I680_I580_DUB": (37.7010, -121.9240, "I-680 / I-580 Jct (Dublin)"),
    "CA_I880_I580_SL":  (37.7110, -122.1380, "I-880 / I-580 / SR-238 (San Leandro)"),
    "CA_US101_GILROY":  (37.0050, -121.5630, "US-101 / SR-152 Jct (Gilroy)"),
    "CA_I580_I205_TRC": (37.7420, -121.5620, "I-580 / I-205 Jct (Tracy)"),
    "CA_I580_I5_PAT":   (37.6010, -121.2580, "I-580 / I-5 Jct (Westley)"),
    "CA_I205_I5_LAT":   (37.7980, -121.3090, "I-205 / I-5 Jct (Lathrop)"),

    # Central Valley (Stockton -> Modesto -> Fresno -> Bakersfield)
    "CA_I5_SR4_STK":    (37.9430, -121.3020, "I-5 / SR-4 Jct (Stockton)"),
    "CA_SR99_SR4_STK":  (37.9400, -121.2520, "SR-99 / SR-4 / Arch (Stockton)"),
    "CA_SR99_SR120_MT": (37.7980, -121.2130, "SR-99 / SR-120 Jct (Manteca)"),
    "CA_SR99_MOD":      (37.6390, -120.9960, "SR-99 / Modesto"),
    "CA_SR99_SR152_CH": (37.1190, -120.2330, "SR-99 / SR-152 Jct (Chowchilla)"),
    "CA_I5_SR152_LB":   (37.0580, -120.9850, "I-5 / SR-152 Jct (Santa Nella)"),
    "CA_SR99_SFRS":     (36.6880, -119.7760, "SR-99 / North Ave (South Fresno)"),
    "CA_SR99_SR46_FAM": (35.59801, -119.20816, "SR-99 / SR-46 Jct (Famoso)"),
    "CA_I5_SR46_LH":    (35.6160, -119.6980, "I-5 / SR-46 Jct (Lost Hills)"),
    "CA_SR99_SR58_BFL": (35.3540, -119.0440, "SR-99 / SR-58 Jct (Bakersfield)"),
    "CA_I5_SR99_WR":    (34.9960, -118.9520, "I-5 / SR-99 Jct (Wheeler Ridge)"),

    # Central Coast
    "CA_US101_SAL":     (36.6777, -121.6555, "US-101 / Salinas"),
    "CA_US101_SR46_PR": (35.64267, -120.68753, "US-101 / SR-46 Jct (Paso Robles)"),
    "CA_US101_SLO":     (35.2828, -120.6596, "US-101 / San Luis Obispo"),
    "CA_US101_SB":      (34.4208, -119.6982, "US-101 / Santa Barbara"),
    "CA_US101_I405_SO": (34.1550, -118.4690, "US-101 / I-405 Jct (Sherman Oaks)"),

    # Mojave / Desert
    "CA_SR58_SR14_MOJ": (35.0525, -118.1739, "SR-58 / SR-14 Jct (Mojave)"),
    "CA_I15_I40_BST":   (34.8920, -117.0180, "I-15 / I-40 / SR-58 Jct (Barstow)"),

    # Greater Los Angeles & Inland Empire
    "CA_I5_I405_SFV":   (34.2830, -118.4580, "I-5 / I-405 / SR-14 Jct (Sylmar)"),
    "CA_I5_I210_ELA":   (34.3070, -118.4730, "I-5 / I-210 Jct (Sylmar)"),
    "CA_I5_I710_COM":   (34.0060, -118.1650, "I-5 / I-710 Jct (Commerce)"),
    "CA_I5_I605_DW":    (33.9490, -118.1060, "I-5 / I-605 Jct (Downey)"),
    "CA_I5_I10_DTLA":   (34.0510, -118.2150, "I-5 / I-10 / US-101 Jct (East LA)"),
    "CA_I10_I710_ELA":  (34.0630, -118.1560, "I-10 / I-710 Jct (Monterey Park)"),
    "CA_I10_I605_BP":   (34.0720, -117.9970, "I-10 / I-605 Jct (Baldwin Park)"),
    "CA_I10_I15_ONT":   (34.0680, -117.5610, "I-10 / I-15 Jct (Ontario)"),
    "CA_I10_I215_SBD":  (34.0650, -117.3020, "I-10 / I-215 Jct (San Bernardino)"),
    "CA_I10_INDIO":     (33.7430, -116.2150, "I-10 / Indio"),
    "CA_I210_I605_IRW": (34.1320, -117.9590, "I-210 / I-605 Jct (Irwindale)"),
    "CA_I210_I15_RAN":  (34.1360, -117.5510, "I-210 / I-15 Jct (Rancho Cucamonga)"),
    "CA_I215_I15_DEV":  (34.2050, -117.3860, "I-215 / I-15 Jct (Devore)"),
    "CA_I215_SR60_MOR": (33.9370, -117.2790, "I-215 / SR-60 Jct (Moreno Valley)"),
    "CA_SR60_I605_COI": (34.0010, -117.9990, "SR-60 / I-605 Jct (City of Industry)"),
    "CA_SR60_I15_MIR":  (34.0310, -117.5570, "SR-60 / I-15 Jct (Mira Loma)"),
    "CA_I710_LB_PORT":  (33.7700, -118.2150, "I-710 South Terminus (Port of LB)"),
    "CA_I110_I105_LAX": (33.9280, -118.2820, "I-110 / I-105 Jct (South LA)"),
    "CA_I405_I105_LAX": (33.9310, -118.3700, "I-405 / I-105 Jct (LAX)"),
    "CA_I405_I710_LB":  (33.8160, -118.2080, "I-405 / I-710 Jct (Long Beach)"),
    "CA_I405_I605_LB":  (33.7880, -118.0810, "I-405 / I-605 Jct (Seal Beach)"),
    "CA_I405_I5_IRV":   (33.6490, -117.7370, "I-405 / I-5 Jct (Irvine)"),
    "CA_SR91_I710_CMP": (33.8740, -118.1870, "SR-91 / I-710 Jct (Compton)"),
    "CA_SR91_I605_CER": (33.8780, -118.0970, "SR-91 / I-605 Jct (Cerritos)"),
    "CA_SR91_I15_COR":  (33.8780, -117.5390, "SR-91 / I-15 Jct (Corona)"),

    # San Diego & Imperial
    "CA_I15_I215_MUR":  (33.5410, -117.1630, "I-15 / I-215 Jct (Murrieta)"),
    "CA_I5_I805_LJ":    (32.9050, -117.2240, "I-5 / I-805 Merge (Sorrento Valley)"),
    "CA_I5_I8_SD":      (32.7560, -117.2020, "I-5 / I-8 Jct (San Diego)"),
    "CA_I8_I805_SD":    (32.7710, -117.1290, "I-8 / I-805 Jct (Mission Valley)"),
    "CA_I8_I15_SD":     (32.7790, -117.1070, "I-8 / I-15 Jct (San Diego)"),
    "CA_I805_SR905_OT": (32.5670, -117.0180, "I-805 / SR-905 Jct (Otay Mesa)"),
    "CA_SR905_OTAY":    (32.5580, -116.9560, "SR-905 / Otay Mesa Port of Entry"),
    "CA_I8_ELCENTRO":   (32.7680, -115.5630, "I-8 / El Centro"),
}

# Highway corridors: (highway_name, fwd_dir, rev_dir, area_type, base_speed, [node_ids])
CORRIDORS = [
    ("I-5", "SB", "NB", "rural", 55, ["BORDER_CA_OR_I5", "CA_I5_REDDING", "CA_I5_REDBLUFF", "CA_I5_DUNNIGAN", "CA_I5_I80_SAC"]),
    ("I-5", "SB", "NB", "suburban", 55, ["CA_I5_I80_SAC", "CA_I5_SR4_STK", "CA_I205_I5_LAT"]),
    ("I-5", "SB", "NB", "rural", 55, ["CA_I205_I5_LAT", "CA_I580_I5_PAT", "CA_I5_SR152_LB", "CA_I5_SR46_LH", "CA_I5_SR99_WR"]),
    ("I-5", "SB", "NB", "suburban", 55, ["CA_I5_SR99_WR", "CA_I5_I210_ELA", "CA_I5_I405_SFV"]),
    ("I-5", "SB", "NB", "urban", 55, ["CA_I5_I405_SFV", "CA_I5_I10_DTLA", "CA_I5_I710_COM", "CA_I5_I605_DW", "CA_I405_I5_IRV"]),
    ("I-5", "SB", "NB", "suburban", 55, ["CA_I405_I5_IRV", "CA_I5_I805_LJ", "CA_I5_I8_SD"]),

    ("SR-99", "SB", "NB", "rural", 55, ["CA_I5_REDBLUFF", "CA_US50_SAC"]),
    ("SR-99", "SB", "NB", "suburban", 55, ["CA_US50_SAC", "CA_SR99_SR4_STK", "CA_SR99_SR120_MT", "CA_SR99_MOD"]),
    ("SR-99", "SB", "NB", "rural", 55, ["CA_SR99_MOD", "CA_SR99_SR152_CH", "CA_SR99_SFRS", "CA_SR99_SR46_FAM", "CA_SR99_SR58_BFL", "CA_I5_SR99_WR"]),

    ("I-80", "EB", "WB", "urban", 55, ["CA_I80_SF_BRIDGE", "CA_I80_I880_OAK", "CA_I80_I680_FF"]),
    ("I-80", "EB", "WB", "suburban", 55, ["CA_I80_I680_FF", "CA_I80_I505_VAC", "CA_I80_WSAC", "CA_I5_I80_SAC"]),
    ("I-80", "EB", "WB", "rural", 55, ["CA_I5_I80_SAC", "CA_I80_TRUCKEE", "BORDER_CA_NV_I80"]),
    ("I-505", "SB", "NB", "rural", 55, ["CA_I5_DUNNIGAN", "CA_I80_I505_VAC"]),

    ("US-50", "EB", "WB", "urban", 55, ["CA_I80_WSAC", "CA_US50_SAC"]),
    ("US-101", "SB", "NB", "urban", 55, ["CA_I80_SF_BRIDGE", "CA_US101_SSF", "CA_US101_I880_SJ"]),
    ("US-101", "SB", "NB", "suburban", 55, ["CA_US101_I880_SJ", "CA_US101_GILROY"]),
    ("US-101", "SB", "NB", "rural", 55, ["CA_US101_GILROY", "CA_US101_SAL", "CA_US101_SR46_PR", "CA_US101_SLO", "CA_US101_SB"]),
    ("US-101", "SB", "NB", "urban", 55, ["CA_US101_SB", "CA_US101_I405_SO", "CA_I5_I10_DTLA"]),

    ("I-280", "SB", "NB", "urban", 55, ["CA_I280_SF", "CA_I280_I880_SJ"]),
    ("I-880", "SB", "NB", "urban", 55, ["CA_I80_I880_OAK", "CA_I880_I580_SL", "CA_US101_I880_SJ", "CA_I280_I880_SJ"]),
    ("I-680", "SB", "NB", "suburban", 55, ["CA_I80_I680_FF", "CA_I680_I580_DUB", "CA_US101_I880_SJ"]),
    ("I-580", "EB", "WB", "suburban", 55, ["CA_I880_I580_SL", "CA_I680_I580_DUB", "CA_I580_I205_TRC"]),
    ("I-580", "EB", "WB", "rural", 55, ["CA_I580_I205_TRC", "CA_I580_I5_PAT"]),
    ("I-205", "EB", "WB", "suburban", 55, ["CA_I580_I205_TRC", "CA_I205_I5_LAT"]),
    ("SR-4", "EB", "WB", "suburban", 55, ["CA_I5_SR4_STK", "CA_SR99_SR4_STK"]),
    ("SR-152", "EB", "WB", "rural", 55, ["CA_US101_GILROY", "CA_I5_SR152_LB", "CA_SR99_SR152_CH"]),
    ("SR-46", "EB", "WB", "rural", 55, ["CA_US101_SR46_PR", "CA_I5_SR46_LH", "CA_SR99_SR46_FAM"]),
    ("SR-58", "EB", "WB", "rural", 55, ["CA_SR99_SR58_BFL", "CA_SR58_SR14_MOJ", "CA_I15_I40_BST"]),
    ("SR-14", "SB", "NB", "rural", 55, ["CA_SR58_SR14_MOJ", "CA_I5_I405_SFV"]),

    ("I-10", "EB", "WB", "urban", 55, ["CA_I5_I10_DTLA", "CA_I10_I710_ELA", "CA_I10_I605_BP", "CA_I10_I15_ONT", "CA_I10_I215_SBD"]),
    ("I-10", "EB", "WB", "rural", 55, ["CA_I10_I215_SBD", "CA_I10_INDIO", "BORDER_CA_AZ_I10"]),
    ("I-210", "EB", "WB", "urban", 55, ["CA_I5_I210_ELA", "CA_I210_I605_IRW", "CA_I210_I15_RAN", "CA_I215_I15_DEV"]),
    ("SR-60", "EB", "WB", "urban", 55, ["CA_I5_I710_COM", "CA_SR60_I605_COI", "CA_SR60_I15_MIR", "CA_I215_SR60_MOR"]),
    ("SR-91", "EB", "WB", "urban", 55, ["CA_I110_I105_LAX", "CA_SR91_I710_CMP", "CA_SR91_I605_CER", "CA_SR91_I15_COR"]),
    ("I-105", "EB", "WB", "urban", 55, ["CA_I405_I105_LAX", "CA_I110_I105_LAX", "CA_I5_I605_DW"]),
    ("I-405", "SB", "NB", "urban", 55, ["CA_I5_I405_SFV", "CA_US101_I405_SO", "CA_I405_I105_LAX", "CA_I405_I710_LB", "CA_I405_I605_LB", "CA_I405_I5_IRV"]),
    ("I-710", "SB", "NB", "urban", 55, ["CA_I10_I710_ELA", "CA_I5_I710_COM", "CA_SR91_I710_CMP", "CA_I405_I710_LB", "CA_I710_LB_PORT"]),
    ("I-605", "SB", "NB", "urban", 55, ["CA_I210_I605_IRW", "CA_I10_I605_BP", "CA_SR60_I605_COI", "CA_I5_I605_DW", "CA_SR91_I605_CER", "CA_I405_I605_LB"]),

    ("I-15", "SB", "NB", "rural", 55, ["BORDER_CA_NV_I15", "CA_I15_I40_BST", "CA_I215_I15_DEV"]),
    ("I-15", "SB", "NB", "suburban", 55, ["CA_I215_I15_DEV", "CA_I210_I15_RAN", "CA_I10_I15_ONT", "CA_SR60_I15_MIR", "CA_SR91_I15_COR", "CA_I15_I215_MUR", "CA_I8_I15_SD"]),
    ("I-215", "SB", "NB", "suburban", 55, ["CA_I215_I15_DEV", "CA_I10_I215_SBD", "CA_I215_SR60_MOR", "CA_I15_I215_MUR"]),
    ("I-40", "EB", "WB", "rural", 55, ["CA_I15_I40_BST", "BORDER_CA_AZ_I40"]),

    ("I-805", "SB", "NB", "urban", 55, ["CA_I5_I805_LJ", "CA_I8_I805_SD", "CA_I805_SR905_OT"]),
    ("SR-905", "EB", "WB", "suburban", 55, ["CA_I805_SR905_OT", "CA_SR905_OTAY"]),
    ("I-8", "EB", "WB", "urban", 55, ["CA_I5_I8_SD", "CA_I8_I805_SD", "CA_I8_I15_SD"]),
    ("I-8", "EB", "WB", "rural", 55, ["CA_I8_I15_SD", "CA_I8_ELCENTRO", "BORDER_CA_AZ_I8"]),
]

# Relocated Terminals -> Largest Logistics / Warehousing Hubs (not downtown!)
TERMINALS = [
    ("LA", "Los Angeles Logistics Hub (Commerce)", "Commerce / Los Angeles", 33.9980, -118.1550, "Commerce / Vernon Industrial Zone", True, True, ["Food Grade"]),
    ("SF", "South San Francisco Logistics Hub", "South San Francisco", 37.6540, -122.4040, "South SF Industrial Park (US-101)", True, False, []),
    ("SD", "San Diego Otay Mesa Hub", "San Diego", 32.5580, -116.9560, "Otay Mesa Commercial Logistics Zone", True, False, []),
    ("SAC", "West Sacramento Logistics Hub", "West Sacramento", 38.5730, -121.5560, "Port of West Sacramento / I-80", True, False, []),
    ("FRS", "South Fresno Logistics Hub", "Fresno", 36.6880, -119.7580, "South Fresno North Ave Industrial Park", True, True, ["Food Grade"]),
    ("LB", "Port of Long Beach Freight Hub", "Long Beach", 33.7540, -118.2160, "Terminal Island / Port of Long Beach", True, True, ["Food Grade"]),
    ("OAK", "Port of Oakland Freight Hub", "Oakland", 37.8100, -122.3170, "Outer Harbor / Maritime St Logistics Zone", True, True, ["Food Grade"]),
    ("STK", "Stockton Logistics Hub (Arch/Mariposa)", "Stockton", 37.9030, -121.2390, "Arch Airport / Mariposa Rd Industrial Hub", True, True, ["Food Grade"]),
]

# Real terminal -> highway entrance connector edges (miles from hub gate to on-ramp)
CONNECTORS = [
    ("LA",  "CA_I5_I710_COM",  1.3, "Telegraph Rd / I-5 & I-710 On-Ramp"),
    ("SF",  "CA_US101_SSF",    0.8, "Oyster Point Blvd / US-101 On-Ramp"),
    ("SD",  "CA_SR905_OTAY",   0.6, "Siempre Viva Rd / SR-905 On-Ramp"),
    ("SAC", "CA_I80_WSAC",     1.2, "Harbor Blvd / I-80 On-Ramp"),
    ("FRS", "CA_SR99_SFRS",    1.1, "North Ave / SR-99 On-Ramp"),
    ("LB",  "CA_I710_LB_PORT", 1.8, "Ocean Blvd / I-710 South Terminus"),
    ("OAK", "CA_I80_I880_OAK", 1.6, "Maritime St / I-880 & I-80 On-Ramp"),
    ("STK", "CA_SR99_SR4_STK", 2.9, "Arch Rd / SR-99 On-Ramp"),
]

# Build nodes dict
nodes_out = {nid: {"id": nid, "lat": lat, "lng": lng, "name": name, "state": "CA", "is_border": nid.startswith("BORDER_")} for nid, (lat, lng, name) in NODES.items()}
edges_out = []
seg_counter = 0

for hw, fwd_dir, rev_dir, area, speed, chain in CORRIDORS:
    for i in range(len(chain) - 1):
        a_id, b_id = chain[i], chain[i + 1]
        a_lat, a_lng, _ = NODES[a_id]
        b_lat, b_lng, _ = NODES[b_id]
        raw_mi = haversine_mi(a_lat, a_lng, b_lat, b_lng) * ROAD_FACTOR
        n_segs = max(1, math.ceil(raw_mi / TARGET_SEG_MI))
        sub_nodes = [a_id]
        for s in range(1, n_segs):
            frac = s / n_segs
            nid = f"CA_{hw.replace('-', '')}_{seg_counter}_{s}"
            lat = round(a_lat + (b_lat - a_lat) * frac, 5)
            lng = round(a_lng + (b_lng - a_lng) * frac, 5)
            nodes_out[nid] = {"id": nid, "lat": lat, "lng": lng, "name": f"{hw} MP+{round(raw_mi * frac, 1)}", "state": "CA", "is_border": False}
            sub_nodes.append(nid)
        sub_nodes.append(b_id)
        for s in range(len(sub_nodes) - 1):
            u, v = sub_nodes[s], sub_nodes[s + 1]
            un, vn = nodes_out[u], nodes_out[v]
            len_mi = round(max(0.5, haversine_mi(un["lat"], un["lng"], vn["lat"], vn["lng"]) * ROAD_FACTOR), 2)
            base_id = f"CA_{hw.replace('-', '')}_{seg_counter}_{s}"
            coords_fwd = [[un["lat"], un["lng"]], [vn["lat"], vn["lng"]]]
            coords_rev = [[vn["lat"], vn["lng"]], [un["lat"], un["lng"]]]
            edges_out.append({
                "id": f"{base_id}_{fwd_dir}",
                "highway": hw,
                "direction": fwd_dir,
                "from": u,
                "to": v,
                "length_mi": len_mi,
                "base_speed_mph": speed,
                "area_type": area,
                "traffic_state": "clear",
                "speed_multiplier": 1.0,
                "is_closed": False,
                "coords": coords_fwd,
            })
            edges_out.append({
                "id": f"{base_id}_{rev_dir}",
                "highway": hw,
                "direction": rev_dir,
                "from": v,
                "to": u,
                "length_mi": len_mi,
                "base_speed_mph": speed,
                "area_type": area,
                "traffic_state": "clear",
                "speed_multiplier": 1.0,
                "is_closed": False,
                "coords": coords_rev,
            })
        seg_counter += 1

connectors_out = []
for code, entry_node, dist_mi, label in CONNECTORS:
    t = next(x for x in TERMINALS if x[0] == code)
    connectors_out.append({
        "terminal_code": code,
        "entry_node": entry_node,
        "distance_mi": dist_mi,
        "base_speed_mph": 30,
        "label": label,
        "coords": [[t[3], t[4]], [NODES[entry_node][0], NODES[entry_node][1]]],
    })

ca_graph = {
    "state": "CA",
    "version": "1.0.0",
    "segment_target_mi": TARGET_SEG_MI,
    "nodes": list(nodes_out.values()),
    "edges": edges_out,
    "terminal_connectors": connectors_out,
}
with open(os.path.join(STATES_DIR, "ca.json"), "w") as f:
    json.dump(ca_graph, f, indent=2)

index_data = {
    "version": "1.0.0",
    "states": ["ca"],
    "border_nodes": [nid for nid in NODES if nid.startswith("BORDER_")],
    "rest_areas_files": ["rest_areas/ca_rest_areas.json"],
}
with open(os.path.join(ROADS_DIR, "index.json"), "w") as f:
    json.dump(index_data, f, indent=2)

# Real major California Caltrans Safety Roadside Rest Areas & Truck Stops
REST_AREAS = [
    {"id": "RA_CA_I5_TEJON", "name": "Tejon Pass / Lebec Rest Area (Laval Rd Truck Stops)", "highway": "I-5", "direction": "NB/SB", "type": "Commercial Truck Stop", "lat": 34.9780, "lng": -118.9470, "parking_spaces": 300, "amenities": ["Restrooms", "Diesel", "Scales", "Food"]},
    {"id": "RA_CA_I5_BUTTONWILLOW", "name": "Buttonwillow Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 35.4010, "lng": -119.5120, "parking_spaces": 60, "amenities": ["Restrooms", "Water", "Picnic"]},
    {"id": "RA_CA_I5_COALINGA", "name": "Coalinga-Avenal Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 36.1120, "lng": -120.1330, "parking_spaces": 65, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I5_JOHN_CHUCK", "name": "John 'Chuck' Erreca Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 36.8980, "lng": -120.8460, "parking_spaces": 70, "amenities": ["Restrooms", "Water", "Pet Area"]},
    {"id": "RA_CA_I5_WESTLEY", "name": "Westley Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 37.5540, "lng": -121.2180, "parking_spaces": 55, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I5_DUNNIGAN", "name": "Dunnigan Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 38.8940, "lng": -121.9720, "parking_spaces": 50, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I5_MAXWELL", "name": "Maxwell Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 39.2770, "lng": -122.1920, "parking_spaces": 60, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I5_ALISAL", "name": "Camp Pendleton / Aliso Creek Rest Area", "highway": "I-5", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 33.2490, "lng": -117.4240, "parking_spaces": 80, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_SR99_TIPTON", "name": "Tipton Rest Area", "highway": "SR-99", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 36.0600, "lng": -119.3130, "parking_spaces": 45, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_SR99_CHOWCHILLA", "name": "Chowchilla / Enoch Christoffersen Rest Area", "highway": "SR-99", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 37.4530, "lng": -120.7790, "parking_spaces": 55, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I80_HUNTER", "name": "Hunter Hill Rest Area", "highway": "I-80", "direction": "WB", "type": "Caltrans Rest Area", "lat": 38.1220, "lng": -122.2120, "parking_spaces": 35, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I80_DONNER", "name": "Donner Summit Rest Area", "highway": "I-80", "direction": "EB/WB", "type": "Caltrans Rest Area", "lat": 39.3420, "lng": -120.3270, "parking_spaces": 50, "amenities": ["Restrooms", "Water", "Chain Area"]},
    {"id": "RA_CA_I10_ONTARIO", "name": "TA / Petro Ontario Stopping Center", "highway": "I-10", "direction": "EB/WB", "type": "Commercial Truck Stop", "lat": 34.0660, "lng": -117.5620, "parking_spaces": 450, "amenities": ["Restrooms", "Diesel", "Scales", "Showers", "Food"]},
    {"id": "RA_CA_I10_WHITEWATER", "name": "Whitewater Rest Area", "highway": "I-10", "direction": "EB/WB", "type": "Caltrans Rest Area", "lat": 33.9220, "lng": -116.6520, "parking_spaces": 60, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I10_CACTUS", "name": "Cactus City Rest Area", "highway": "I-10", "direction": "EB/WB", "type": "Caltrans Rest Area", "lat": 33.6810, "lng": -115.9660, "parking_spaces": 55, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I15_BARSTOW", "name": "Pilot / Love's Barstow Freight Plaza", "highway": "I-15", "direction": "NB/SB", "type": "Commercial Truck Stop", "lat": 34.8660, "lng": -117.0780, "parking_spaces": 220, "amenities": ["Restrooms", "Diesel", "Scales", "Food"]},
    {"id": "RA_CA_I15_VALLIS", "name": "Valley Wells Rest Area", "highway": "I-15", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 35.4680, "lng": -115.6610, "parking_spaces": 60, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I40_LUDLOW", "name": "Fenner Rest Area", "highway": "I-40", "direction": "EB/WB", "type": "Caltrans Rest Area", "lat": 34.8190, "lng": -115.1760, "parking_spaces": 45, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_I8_BUCKMAN", "name": "Buckman Springs Rest Area", "highway": "I-8", "direction": "EB/WB", "type": "Caltrans Rest Area", "lat": 32.7900, "lng": -116.4940, "parking_spaces": 40, "amenities": ["Restrooms", "Water"]},
    {"id": "RA_CA_US101_CAMP_ROBERTS", "name": "Camp Roberts Rest Area", "highway": "US-101", "direction": "NB/SB", "type": "Caltrans Rest Area", "lat": 35.8040, "lng": -120.7510, "parking_spaces": 50, "amenities": ["Restrooms", "Water"]},
]
with open(os.path.join(REST_DIR, "ca_rest_areas.json"), "w") as f:
    json.dump({"state": "CA", "version": "1.0.0", "rest_areas": REST_AREAS}, f, indent=2)

# Update data/terminals_ca.json to relocated logistics hubs
terminals_out = [
    {
        "code": code,
        "name": name,
        "city": city,
        "state": "CA",
        "lat": lat,
        "lng": lng,
        "logistics_zone": zone,
        "is_hq": (code == "LA"),
        "is_active": True,
        "source": "Relocated to city's largest logistics/warehousing hub (V5.0.0)",
        "confidence": "Verified / Estimated",
        "has_truck_wash": has_wash,
        "has_tank_washout": has_tank,
        "tank_washout_types": wash_types,
    }
    for code, name, city, lat, lng, zone, has_wash, has_tank, wash_types in TERMINALS
]
with open(os.path.join(ROOT, "data", "terminals_ca.json"), "w") as f:
    json.dump(terminals_out, f, indent=2)

print(f"Built CA road graph: {len(nodes_out)} nodes, {len(edges_out)} directed edges, {len(connectors_out)} terminal connectors, {len(REST_AREAS)} rest areas.")
print(f"Relocated {len(terminals_out)} terminals to logistics hubs.")
