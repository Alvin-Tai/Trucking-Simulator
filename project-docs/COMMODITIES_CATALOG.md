# Commodities Catalog

> **Version Alignment:** `V6.2.12` / `Schema v21` (`128` commodities, `15` dual-class LTL/FTL).

> Source: `data/commodities.json` (Updated: 2026-12-30, Total: **128** commodities)

## Summary

| Trailer Type | Count | Load Class | Billing Units | 
| ----- | ----- | ----- | ----- | 
| Dry Van | 61 | LTL / FTL / LTL+FTL | `lbs · cu ft · plt` | 
| Reefer | 39 | LTL / FTL / LTL+FTL | `lbs · cu ft · plt` + temp mode | 
| Tanker | 12 | FTL (Dedicated) only | `lbs · gal` (Food Grade) | 
| Grain | 16 | FTL (Dedicated) only | `lbs · cu ft` (Bulk) | 
| **Total** | **128** | — | — | 

## Dry Van (61)

| ID | Name | Category | Mode | Season / Holiday | Pallets | Weight/Plt (lbs) | Cu Ft/Plt | Declared Value (USD) | Origin → Dest | Weight | 
| ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | 
| `imp_electronics_ltl` | Imported Consumer Electronics (Pallets) | Electronics | LTL / FTL | Year-round | 4–10 | 750–1200 | 85–115 | \$35,000–$95,000 | LA, LB, OAK → SF, SAC, SD, FRS, STK | 3 | 
| `imp_electronics_ftl` | High-Value TV & Server Racks (Full Load) | Electronics | FTL (Dedicated) | Year-round | 18–24 | 900–1300 | 95–120 | \$110,000–$240,000 | LA, LB → SF, SAC, SD | 1 | 
| `retail_apparel_ltl` | Retail Apparel Cartons | Apparel | LTL | Year-round | 6–14 | 420–720 | 95–125 | \$18,000–$52,000 | LA, LB, OAK → SF, SD, SAC, FRS, STK | 3 | 
| `furniture_boxed_ltl` | Flat-Pack Home Furniture | Home Goods | LTL | Year-round | 5–12 | 800–1250 | 100–130 | \$12,000–$36,000 | LA, LB, OAK → SF, SAC, SD, FRS | 3 | 
| `auto_parts_ltl` | Aftermarket Automotive Parts | Automotive | LTL | Year-round | 4–12 | 1100–1750 | 75–100 | \$14,000–$48,000 | LA, LB, SD → SF, SAC, OAK, FRS, STK | 3 | 
| `ecommerce_parcels_ltl` | Consolidated E-Commerce Parcel Gaylords | Parcel | LTL | Year-round | 6–14 | 500–880 | 95–125 | \$15,000–$42,000 | LA, SF, OAK, SAC, SD → LA, SF, OAK, SAC, SD, FRS | 4 | 
| `paper_packaging_ltl` | Corrugated Shipping Boxes & Paper Towels | Packaging | LTL | Year-round | 6–14 | 450–750 | 105–130 | \$5,000–$16,000 | SAC, OAK, LA → FRS, SF, SD, LB | 2 | 
| `canned_tomato_ftl` | Canned Tomato Products (Case Pallets) | Grocery | FTL (Dedicated) | Storage \[7,8,9,10\] | 20–24 | 1550–1800 | 80–95 | \$22,000–$45,000 | FRS, SAC → LA, LB, SF, OAK, SD | 2 | 
| `bottled_beverages_ftl` | Bottled Craft Beverages & Sparkling Water | Beverage | FTL (Dedicated) | Year-round | 18–22 | 1650–1950 | 78–92 | \$18,000–$38,000 | SD, SAC, SF → LA, LB, OAK, FRS | 2 | 
| `roasted_coffee_ltl` | Bagged Roasted Coffee Beans | Grocery | LTL | Year-round | 4–10 | 900–1300 | 75–95 | \$25,000–$68,000 | SF, OAK → LA, SD, SAC, FRS | 2 | 
| `shelled_almonds_ltl` | Central Valley Shelled Almonds (Totes) | Agriculture | LTL / FTL | Storage \[8,9,10\] | 5–12 | 1400–1750 | 70–90 | \$28,000–$72,000 | FRS, SAC → LB, OAK, LA, SF | 3 | 
| `building_hardware_ltl` | Commercial Hardware & Fasteners | Industrial | LTL | Year-round | 4–10 | 1450–1950 | 60–82 | \$9,000–$24,000 | SAC, LA, SD → SF, OAK, FRS, LB | 2 | 
| `shelled_walnuts_ltl` | San Joaquin Valley Shelled Walnuts (Cartons) | Agriculture | LTL / FTL | Storage \[9,10,11\] | 6–14 | 1100–1450 | 85–105 | \$22,000–$52,000 | STK, FRS → LA, LB, OAK, SF, SAC | 3 | 
| `roasted_pistachios_ltl` | Roasted In-Shell Pistachios (Retail Cases) | Agriculture | LTL | Year-round | 5–12 | 950–1300 | 90–110 | \$28,000–$65,000 | FRS, STK → LA, SF, SD, OAK, SAC | 2 | 
| `sun_dried_raisins_ltl` | Central Valley Seedless Raisins (Bulk Cases) | Food & Beverage | LTL | Year-round | 6–14 | 1200–1550 | 80–95 | \$16,000–$38,000 | FRS → STK, SAC, LA, OAK, SF | 2 | 
| `bagged_ca_rice_ftl` | California Medium-Grain White Rice (50 lb Bags) | Food & Beverage | FTL (Dedicated) | Year-round | 20–24 | 1800–1900 | 70–85 | \$18,000–$30,000 | SAC, STK → LA, LB, OAK, SF, SD | 2 | 
| `bulk_flour_pallets_ftl` | Enriched All-Purpose Wheat Flour (Palletized Sacks) | Food & Beverage | FTL (Dedicated) | Year-round | 18–22 | 1850–2000 | 70–85 | \$14,000–$24,000 | STK, SAC → LA, SF, OAK, FRS, SD | 2 | 
| `dry_pasta_cases_ltl` | Dry Semolina Pasta (Foodservice Cases) | Food & Beverage | LTL | Year-round | 6–14 | 900–1250 | 95–115 | \$12,000–$28,000 | STK, SAC, LA → SF, OAK, SD, FRS | 2 | 
| `canned_beans_soups_ltl` | Canned Legumes & Ready-to-Serve Soups | Food & Beverage | LTL | Year-round | 8–16 | 1350–1650 | 75–90 | \$14,000–$32,000 | STK, SAC, FRS → LA, SF, OAK, SD | 2 | 
| `packaged_olive_oil_ltl` | Bottled California Extra-Virgin Olive Oil (Cases) | Food & Beverage | LTL | Year-round | 4–10 | 1150–1450 | 75–95 | \$24,000–$60,000 | SAC, STK, FRS → LA, SF, OAK, SD | 2 | 
| `boxed_cereal_snacks_ltl` | Breakfast Cereals & Granola Bars (Pallets) | Food & Beverage | LTL | Year-round | 8–16 | 500–750 | 110–130 | \$15,000–$35,000 | SAC, STK, LA → SF, OAK, SD, FRS | 2 | 
| `bottled_spring_water_ftl` | Bottled Purified Spring Water (Shrink-Wrapped) | Food & Beverage | FTL (Dedicated) | Year-round | 20–24 | 1800–1920 | 75–90 | \$8,000–$15,000 | LA, SAC, SD → SF, OAK, STK, FRS, LB | 2 | 
| `energy_drinks_cans_ltl` | Canned Energy Drinks & Electrolyte Cases | Food & Beverage | LTL | Year-round | 6–14 | 1450–1750 | 75–90 | \$18,000–$42,000 | LA, SD, LB → SF, OAK, SAC, STK, FRS | 2 | 
| `hot_sauce_condiments_ltl` | Bottled Condiments, Salsa & Hot Sauce Cases | Food & Beverage | LTL | Year-round | 5–12 | 1250–1550 | 75–95 | \$14,000–$34,000 | LA, STK, FRS → SF, OAK, SAC, SD | 2 | 
| `dry_pet_food_bags_ltl` | Dry Dog & Cat Food (Palletized Kibble Bags) | Consumer Goods | LTL | Year-round | 8–16 | 1300–1650 | 85–105 | \$16,000–$38,000 | STK, SAC, LA → SF, OAK, SD, FRS | 2 | 
| `household_detergent_ltl` | Laundry Detergent Jugs & Dishwashing Cartons | Consumer Goods | LTL | Year-round | 6–14 | 1350–1700 | 80–95 | \$14,000–$32,000 | LA, LB, STK → SF, OAK, SAC, SD, FRS | 2 | 
| `bath_tissue_pallets_ftl` | Packaged Bath Tissue & Facial Tissue (Full Load) | Paper Products | FTL (Dedicated) | Year-round | 22–26 | 420–580 | 125–140 | \$16,000–$28,000 | STK, SAC, LA → SF, OAK, SD, FRS | 1 | 
| `office_copy_paper_ltl` | Palletized 8.5x11 Copy Paper & Envelopes | Paper Products | LTL | Year-round | 6–12 | 1500–1800 | 65–80 | \$12,000–$26,000 | OAK, LA, STK → SF, SAC, SD, FRS | 2 | 
| `printed_books_text_ltl` | Hardcover Textbooks & Retail Books (Cartons) | Retail | LTL | Year-round | 4–10 | 1250–1550 | 65–85 | \$18,000–$45,000 | SF, OAK, LA → SD, SAC, STK, FRS | 2 | 
| `imported_small_appliances_ltl` | Imported Kitchen & Home Small Appliances | Electronics | LTL | Year-round | 6–12 | 650–950 | 105–125 | \$26,000–$68,000 | LB, LA, OAK → SF, SAC, STK, FRS, SD | 3 | 
| `led_lighting_fixtures_ltl` | Commercial LED Lighting Fixtures & Drivers | Industrial | LTL | Year-round | 5–12 | 650–950 | 100–120 | \$22,000–$56,000 | LA, LB, SD → SF, OAK, SAC, STK, FRS | 2 | 
| `cordless_power_tools_ltl` | Cordless Power Tools & Contractor Kits | Hardware | LTL | Year-round | 4–10 | 950–1300 | 85–105 | \$32,000–$82,000 | LB, LA, OAK → SAC, STK, FRS, SD, SF | 2 | 
| `passenger_tires_ltl` | New Passenger & Light-Truck Tires (Stacked) | Automotive | LTL | Year-round | 8–16 | 700–950 | 110–130 | \$18,000–$44,000 | LB, LA, OAK → SAC, STK, FRS, SD, SF | 2 | 
| `aluminum_wheels_ltl` | Boxed Alloy Wheels & Brake Rotor Assemblies | Automotive | LTL | Year-round | 4–10 | 1250–1600 | 75–95 | \$22,000–$54,000 | LB, LA → SD, OAK, SF, SAC, STK | 2 | 
| `athletic_footwear_ltl` | Imported Athletic Footwear & Sportswear Cases | Apparel | LTL | Year-round | 6–14 | 520–760 | 110–130 | \$34,000–$85,000 | LB, LA, OAK → SF, SAC, SD, STK | 3 | 
| `outdoor_sporting_gear_ltl` | Camping Gear, Coolers & Sporting Goods | Retail | LTL | Year-round | 6–12 | 480–720 | 115–135 | \$20,000–$48,000 | LB, OAK, SD → LA, SF, SAC, STK, FRS | 2 | 
| `toy_games_cartons_ltl` | Board Games, Plush Toys & Seasonal Retail | Retail | LTL | Year-round | 6–14 | 420–680 | 115–135 | \$18,000–$46,000 | LB, LA, OAK → SF, SAC, STK, SD, FRS | 2 | 
| `ceramic_floor_tile_ltl` | Boxed Porcelain & Ceramic Floor Tile | Building Materials | LTL | Year-round | 4–8 | 2100–2450 | 45–60 | \$12,000–$28,000 | LA, LB, STK → SF, OAK, SAC, SD, FRS | 2 | 
| `engineered_flooring_ltl` | Cartoned Engineered Hardwood Flooring Planks | Building Materials | LTL | Year-round | 6–12 | 1400–1750 | 70–85 | \$18,000–$42,000 | STK, OAK, LA → SF, SAC, SD, FRS | 2 | 
| `plumbing_valves_fittings_ltl` | Copper & PVC Plumbing Valves & Fittings | Building Materials | LTL | Year-round | 4–10 | 1150–1500 | 75–95 | \$20,000–$52,000 | LA, STK, SAC → SF, OAK, SD, FRS | 2 | 
| `hvac_air_handlers_ltl` | Packaged HVAC Ducting & Air Handler Units | Industrial | LTL | Year-round | 5–10 | 750–1050 | 110–130 | \$26,000–$64,000 | SAC, STK, LA → SF, OAK, SD, FRS | 2 | 
| `ambient_medical_supplies_ltl` | Sterile Gauze, IV Kits & Surgical Disposables | Medical | LTL | Year-round | 5–11 | 600–850 | 95–115 | \$38,000–$90,000 | SD, LA → SF, OAK, SAC, STK, FRS | 2 | 
| `lab_glassware_ltl` | Biotech Laboratory Glassware & Pipette Tips | Medical | LTL | Year-round | 4–9 | 650–900 | 95–115 | \$30,000–$72,000 | SD, SF, OAK → LA, SAC, STK | 2 | 
| `hotel_linens_towels_ltl` | Commercial Hotel Linens, Sheets & Towels | Hospitality | LTL | Year-round | 6–12 | 650–900 | 105–125 | \$14,000–$32,000 | LA, LB → SF, SD, OAK, SAC, STK | 2 | 
| `plastic_food_containers_ltl` | Clamshell Produce Boxes & Takeout Packaging | Packaging | LTL | Year-round | 8–16 | 380–580 | 120–140 | \$12,000–$26,000 | STK, LA, SAC → FRS, SF, OAK, SD | 2 | 
| `glass_wine_bottles_empty_ftl` | Empty Glass Wine Bottles (Palletized Cases) | Packaging | FTL (Dedicated) | Year-round | 20–24 | 1500–1750 | 85–105 | \$18,000–$30,000 | OAK, STK, LA → SAC, FRS, SF, SD | 1 | 
| `cosmetics_skincare_ltl` | Packaged Personal Care & Haircare Products | Consumer Goods | LTL | Year-round | 4–10 | 850–1150 | 85–105 | \$28,000–$70,000 | LA, SF, SD → OAK, SAC, STK, FRS | 2 | 
| `office_ergonomic_chairs_ltl` | Boxed Ergonomic Office Chairs & Monitor Arms | Furniture | LTL | Year-round | 6–12 | 520–760 | 115–135 | \$22,000–$52,000 | SF, OAK, LA → SAC, STK, SD, FRS | 2 | 
| `solar_inverters_racking_ltl` | Boxed Solar Micro-Inverters & Mounting Kits | Electronics | LTL | Year-round | 4–10 | 1050–1400 | 85–105 | \$36,000–$88,000 | OAK, SF, SD → LA, SAC, STK, FRS | 2 | 
| `restaurant_equipment_ltl` | Crated Stainless Prep Tables & Small Ovens | Industrial | LTL | Year-round | 4–8 | 850–1200 | 100–120 | \$20,000–$50,000 | LA, STK, SAC → SF, OAK, SD, FRS | 2 | 
| `lny_gift_decor_ltl` | Lunar New Year Gift Boxes & Lanterns | Holiday | LTL | Holiday-only | 4–10 | 500–850 | 95–120 | \$14,000–$38,000 | LB, LA, OAK, SF → SF, OAK, SAC, LA, SD, STK | 5 | 
| `valentine_gift_sets_ltl` | Valentine's Gift Sets & Greeting Cards | Holiday | LTL | Holiday-only | 4–9 | 450–750 | 95–120 | \$18,000–$44,000 | LA, LB, OAK → SF, SAC, SD, FRS, STK | 5 | 
| `easter_candy_decor_ltl` | Easter Candy & Spring Decor | Holiday | LTL | Holiday-only | 5–12 | 650–950 | 95–115 | \$12,000–$32,000 | LA, OAK, STK → SF, SAC, SD, FRS, LB | 5 | 
| `patriotic_party_decor_ltl` | Patriotic Party Supplies & Decor | Holiday | LTL | Holiday-only | 4–10 | 400–700 | 100–125 | \$10,000–$26,000 | LA, LB, OAK → SF, SAC, SD, FRS, STK | 5 | 
| `school_supplies_dry` | Back-to-School Supplies & Backpacks | Seasonal Retail | LTL / FTL | Holiday-only | 6–14 | 700–1050 | 95–115 | \$16,000–$48,000 | LB, LA, OAK → SF, SAC, SD, FRS, STK | 5 | 
| `halloween_pumpkins_ftl` | Halloween Carving Pumpkins (Bins) | Holiday Produce | FTL (Dedicated) | Holiday-only; Strict \[9,10\] | 20–26 | 1100–1500 | 95–115 | \$7,000–$15,000 | STK, SAC, FRS → LA, SF, OAK, SD, LB | 5 | 
| `halloween_costumes_ltl` | Halloween Costumes & Party Decor | Holiday | LTL | Holiday-only | 4–10 | 350–650 | 105–130 | \$12,000–$34,000 | LB, LA, OAK → SF, SAC, SD, FRS, STK | 5 | 
| `christmas_trees_ftl` | Fresh-Cut Christmas Trees | Holiday | FTL (Dedicated) | Holiday-only; Strict \[11,12\] | 20–26 | 900–1300 | 100–120 | \$12,000–$28,000 | SAC → SF, OAK, LA, LB, SD, FRS, STK | 6 | 
| `christmas_decor_ltl` | Christmas Lights & Holiday Decor | Holiday | LTL | Holiday-only | 5–12 | 450–800 | 100–125 | \$15,000–$42,000 | LB, LA, OAK → SF, SAC, SD, FRS, STK | 6 | 
| `packaged_beer_dry` | Packaged Beer Cases (Ambient) | Beverage | LTL / FTL | Year-round | 8–16 | 1400–1900 | 80–100 | \$14,000–$38,000 | LA, SD, SAC, OAK → SF, FRS, STK, LA, SD, LB | 3 | 
| `parcel_linehaul_ftl` | E-Commerce Parcel Linehaul (Drop) | Parcel | FTL (Dedicated) | Year-round | 20–26 | 600–1000 | 105–125 | \$45,000–$95,000 | LA, LB, OAK, STK → SF, SAC, SD, FRS, LA, OAK | 2 | 

## Reefer (39)

| ID | Name | Category | Temp | Mode | Season / Holiday | Pallets | Weight/Plt (lbs) | Cu Ft/Plt | Declared Value (USD) | Origin → Dest | Weight | 
| ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | 
| `chilled_strawberries_ltl` | Chilled Organic Strawberries (Clamshells) | Produce | Chilled | LTL / FTL | Storage \[3,4,5,6,7,8,9,10\] | 6–12 | 950–1250 | 90–110 | \$18,000–$46,000 | FRS → LA, SF, SD, SAC, OAK | 3 | 
| `chilled_table_grapes_ltl` | Fresh Table Grapes (Pre-Cooled) | Produce | Chilled | LTL / FTL | Storage \[7,8,9,10,11\] | 6–14 | 1400–1750 | 85–105 | \$16,000–$42,000 | FRS, SAC → LA, LB, SF, OAK, SD | 3 | 
| `chilled_dairy_packs_ltl` | Packaged Yogurt & Artisan Cheese | Dairy | Chilled | LTL | Year-round | 4–10 | 1200–1600 | 78–95 | \$15,000–$38,000 | FRS, SF → LA, SD, SAC, OAK | 2 | 
| `frozen_salmon_ltl` | Frozen Atlantic Salmon Fillets | Seafood | Frozen | LTL | Year-round | 4–10 | 1300–1700 | 72–92 | \$28,000–$68,000 | LB, LA, OAK → SF, SAC, SD, FRS | 3 | 
| `frozen_ice_cream_ftl` | Frozen Creamery Ice Cream (Full Load) | Dairy | Frozen | FTL (Dedicated) | Year-round | 18–22 | 1100–1450 | 90–110 | \$32,000–$65,000 | FRS, SAC → LA, SF, SD | 1 | 
| `biomed_reagents_ded` | Biomedical Cold-Chain Reagents | Healthcare | Chilled | FTL (Dedicated) | Year-round | 4–8 | 650–950 | 70–90 | \$95,000–$220,000 | SD, SF → LA, SAC, OAK | 1 | 
| `ambient_wine_cases_ltl` | Temperature-Protected Bottled Wine Cases | Beverage | Ambient | LTL / FTL | Year-round | 5–12 | 1450–1750 | 72–88 | \$26,000–$75,000 | SAC, SF, OAK → LA, SD, FRS | 2 | 
| `ambient_chocolate_ltl` | Confectionery & Artisanal Chocolate | Food | Ambient | LTL | Year-round | 4–10 | 1000–1400 | 78–96 | \$22,000–$58,000 | SF, LA → SD, SAC, FRS, OAK | 2 | 
| `chilled_cherries_ltl` | Fresh Bing Cherries (Hydro-Cooled Lugs) | Produce | Chilled | LTL | Strict \[5,6\] | 6–12 | 1100–1350 | 85–105 | \$26,000–$58,000 | STK, FRS → LA, SF, OAK, SD, SAC | 3 | 
| `chilled_peaches_nectarines_ltl` | Fresh Peaches & Nectarines (Tree-Ripened) | Produce | Chilled | LTL | Strict \[5,6,7,8,9\] | 6–14 | 1150–1450 | 85–105 | \$16,000–$36,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_avocados_ltl` | California Hass Avocados (Pre-Cooled Cartons) | Produce | Chilled | LTL / FTL | Storage \[2,3,4,5,6,7,8\] | 6–12 | 1150–1400 | 85–100 | \$24,000–$54,000 | SD, LA → SF, OAK, SAC, STK, FRS | 3 | 
| `chilled_blueberries_ltl` | Fresh Organic Blueberries (Clamshells) | Produce | Chilled | LTL | Year-round | 4–10 | 900–1150 | 90–110 | \$22,000–$48,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_leafy_greens_ltl` | Pre-Washed Spring Mix & Baby Spinach | Produce | Chilled | LTL | Year-round | 6–14 | 750–1000 | 100–120 | \$14,000–$32,000 | FRS, STK → LA, SF, OAK, SD, SAC | 3 | 
| `chilled_broccoli_cauliflower_ltl` | Iced Broccoli Crowns & Cauliflower Cases | Produce | Chilled | LTL / FTL | Year-round | 8–16 | 1100–1400 | 90–110 | \$12,000–$28,000 | FRS, STK → LA, SF, OAK, SAC, SD | 2 | 
| `chilled_navel_oranges_ftl` | Fresh Navel Oranges & Lemons (Full Reefer) | Produce | Chilled | FTL (Dedicated) | Storage \[11,12,1,2,3,4\] | 20–24 | 1650–1850 | 80–95 | \$18,000–$32,000 | FRS → LA, LB, OAK, SF, SAC, STK, SD | 2 | 
| `chilled_cut_flowers_ltl` | Refrigerated Cut Flowers & Floral Bouquets | Floral | Chilled | LTL | Year-round | 4–10 | 500–720 | 110–130 | \$18,000–$42,000 | LA, SD, SF, OAK → OAK, SAC, STK, FRS | 2 | 
| `chilled_butter_cream_ltl` | Grade-AA Butter Blocks & Heavy Cream Cartons | Dairy | Chilled | LTL | Year-round | 6–12 | 1450–1750 | 75–90 | \$24,000–$52,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_fluid_milk_cases_ltl` | Cartoned Whole Milk & Kefir (Retail Dairy) | Dairy | Chilled | LTL | Year-round | 8–14 | 1550–1850 | 75–90 | \$14,000–$30,000 | FRS, STK, SAC → LA, SF, OAK, SD | 2 | 
| `chilled_fresh_beef_ltl` | Vacuum-Packed Prime Beef Cuts (Boxed) | Protein | Chilled | LTL | Year-round | 6–12 | 1450–1750 | 70–85 | \$38,000–$82,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_poultry_cases_ltl` | Chilled Chicken Breasts & Turkey Cuts | Protein | Chilled | LTL / FTL | Year-round | 6–14 | 1400–1700 | 75–90 | \$20,000–$46,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_deli_meats_ltl` | Sliced Deli Meats, Bacon & Smoked Sausage | Protein | Chilled | LTL | Year-round | 5–10 | 1250–1550 | 75–90 | \$24,000–$54,000 | LA, SAC, STK → SF, OAK, SD, FRS | 2 | 
| `chilled_shell_eggs_ltl` | Cartoned Grade-A Shell Eggs (Cooled) | Dairy | Chilled | LTL | Year-round | 8–14 | 950–1200 | 95–115 | \$14,000–$32,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_raw_dough_ltl` | Refrigerated Artisan Bread & Pizza Dough | Bakery | Chilled | LTL | Year-round | 5–12 | 1200–1500 | 80–95 | \$14,000–$30,000 | SAC, STK, OAK → LA, SF, SD, FRS | 2 | 
| `frozen_shrimp_seafood_ltl` | IQF Frozen Pacific Shrimp & Scallops | Seafood | Frozen | LTL | Year-round | 4–10 | 1250–1550 | 75–95 | \$36,000–$84,000 | LB, LA, OAK → SF, SD, SAC, STK, FRS | 2 | 
| `frozen_french_fries_ftl` | Frozen Seasoned French Fries (Full Load) | Frozen Food | Frozen | FTL (Dedicated) | Year-round | 20–24 | 1550–1750 | 85–100 | \$22,000–$36,000 | SAC, STK, FRS → LA, SF, OAK, SD | 1 | 
| `frozen_pizza_entrees_ltl` | Frozen Retail Pizzas & Ready Meals | Frozen Food | Frozen | LTL | Year-round | 8–16 | 1000–1300 | 90–110 | \$18,000–$40,000 | LA, SAC, STK → SF, OAK, SD, FRS | 2 | 
| `frozen_mixed_berries_ltl` | IQF Frozen Strawberries, Peaches & Berries | Frozen Food | Frozen | LTL | Year-round | 8–16 | 1300–1600 | 80–95 | \$20,000–$44,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `frozen_vegetables_cases_ltl` | Frozen Broccoli, Peas & Corn Blend Cases | Frozen Food | Frozen | LTL | Year-round | 8–16 | 1250–1550 | 80–95 | \$14,000–$30,000 | FRS, STK → LA, SF, OAK, SD, SAC | 2 | 
| `chilled_probiotics_enzymes_ltl` | Food Enzymes & Probiotic Culture Vials | Biotech | Chilled | LTL | Year-round | 2–6 | 650–950 | 80–100 | \$45,000–$98,000 | SD, SF, OAK → LA, SAC, STK | 1 | 
| `ambient_craft_beer_kegs_ltl` | Temp-Protected Craft Beer Cans & Kegs | Beverage | Ambient | LTL / FTL | Year-round | 6–12 | 1450–1750 | 75–90 | \$18,000–$42,000 | SD, SF, OAK, SAC → LA, STK, FRS | 2 | 
| `ambient_latex_coatings_ltl` | Freeze-Protected Architectural Latex Paint | Industrial | Ambient | LTL | Year-round | 6–12 | 1400–1700 | 75–90 | \$16,000–$36,000 | LA, OAK, STK → SF, SD, SAC, FRS | 2 | 
| `lny_citrus_flowers_ltl` | Lunar New Year Mandarin & Blossom Sets | Holiday Produce | Chilled | LTL | Holiday-only | 4–10 | 800–1150 | 90–110 | \$16,000–$42,000 | FRS, LA, OAK, SF → SF, OAK, LA, SD, SAC | 5 | 
| `bbq_meats_reefer` | Chilled BBQ Meats & Burgers | Food Cold Chain | Chilled | LTL / FTL | Year-round | 6–14 | 1300–1750 | 85–105 | \$22,000–$58,000 | FRS, STK, LA → LA, SF, OAK, SD, SAC | 2 | 
| `packaged_ice_reefer` | Bagged Packaged Ice (Pallets) | Cold Chain | Frozen | LTL / FTL | Year-round | 10–20 | 1600–2000 | 75–90 | \$4,000–$10,000 | LA, SAC, FRS, SD → SF, OAK, STK, LA, SD, FRS | 2 | 
| `watermelon_reefer` | Whole Watermelons (Bins) | Produce | Chilled | FTL (Dedicated) | Strict \[5,6,7,8,9\] | 20–24 | 1400–1750 | 95–110 | \$8,000–$18,000 | FRS, STK → LA, SF, OAK, SD, SAC | 3 | 
| `whole_turkeys_reefer` | Frozen Whole Turkeys | Food Cold Chain | Frozen | FTL (Dedicated) | Year-round | 20–24 | 1500–1850 | 80–100 | \$32,000–$68,000 | FRS, STK, SAC → LA, SF, OAK, SD, LB | 1 | 
| `holiday_ham_reefer` | Chilled Spiral Holiday Hams | Food Cold Chain | Chilled | LTL | Year-round | 6–12 | 1200–1600 | 80–95 | \$20,000–$48,000 | LA, FRS, STK → SF, OAK, SD, SAC, LA | 1 | 
| `frozen_chicken_wings` | Frozen Chicken Wings (Cases) | Food Cold Chain | Frozen | LTL / FTL | Year-round | 6–14 | 1350–1750 | 80–95 | \$22,000–$52,000 | FRS, LA, STK → SF, OAK, SD, SAC, LA | 2 | 
| `limes_cilantro_reefer` | Fresh Limes & Cilantro (Cartons) | Produce | Chilled | LTL | Year-round | 5–11 | 900–1250 | 85–105 | \$14,000–$34,000 | SD, LA → SF, OAK, SAC, FRS, STK | 2 | 

## Tanker (12)

| ID | Name | Category | Subtype | Volume (gal) | Density (lb/gal) | Declared Value (USD) | Origin → Dest | Weight | 
| ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | 
| `bulk_milk_tanker` | Bulk Pasteurized Whole Milk | Bulk Liquid | Food Grade | 4500–5200 | 8.6 | \$14,000–$26,000 | FRS, STK → LA, SF, SAC, OAK | 2 | 
| `bulk_soybean_oil_tanker` | Refined Soybean Cooking Oil | Bulk Liquid | Food Grade | 4800–5800 | 7.6 | \$24,000–$46,000 | FRS, LB, SAC → LA, SF, SD, OAK | 2 | 
| `bulk_juice_conc_tanker` | Food-Grade Citrus Juice Concentrate | Bulk Liquid | Food Grade | 4500–5200 | 8.8 | \$28,000–$54,000 | FRS → LA, LB, SAC, SD | 1 | 
| `bulk_skim_milk_tanker` | Bulk Grade-A Skim Milk (3A Sanitary) | Bulk Liquid | Food Grade | 4600–5300 | 8.6 | \$12,000–$22,000 | FRS, STK → LA, OAK, SAC, SF | 2 | 
| `bulk_heavy_cream_tanker` | Bulk Pasteurized Heavy Cream (Food Grade) | Bulk Liquid | Food Grade | 4500–5300 | 8.3 | \$22,000–$38,000 | FRS, STK → LA, OAK, SF, SAC | 1 | 
| `bulk_liquid_whey_tanker` | Bulk Sweet Liquid Whey Concentrate | Bulk Liquid | Food Grade | 4400–5100 | 8.8 | \$10,000–$18,000 | FRS, STK → LA, SAC, OAK | 1 | 
| `bulk_canola_oil_tanker` | Bulk Refined Canola Cooking Oil | Bulk Liquid | Food Grade | 5000–5900 | 7.6 | \$20,000–$34,000 | STK, OAK, LB → LA, FRS, SAC, SF | 2 | 
| `bulk_olive_oil_tanker` | Bulk Extra-Virgin Olive Oil (Food Grade) | Bulk Liquid | Food Grade | 4800–5800 | 7.6 | \$48,000–$82,000 | SAC, STK, FRS → LA, OAK, SF, LB | 1 | 
| `bulk_apple_juice_conc_tanker` | Bulk Apple Juice Concentrate (Food Grade) | Bulk Liquid | Food Grade | 3800–4200 | 10.9 | \$22,000–$36,000 | FRS, STK → LA, OAK, LB, SAC | 1 | 
| `bulk_liquid_sucrose_tanker` | Bulk Liquid Sucrose Syrup (67 Brix) | Bulk Liquid | Food Grade | 3700–4100 | 11.1 | \$16,000–$28,000 | STK, OAK, LB → LA, FRS, SAC, SD | 2 | 
| `bulk_wine_bulk_tanker` | Bulk Finished Table Wine (Sanitary Tank) | Bulk Liquid | Food Grade | 4800–5400 | 8.3 | \$26,000–$48,000 | STK, SAC, FRS → OAK, SF, LA, LB | 2 | 
| `bulk_purified_water_tanker` | Bulk Potable Spring Water (Beverage Plant) | Bulk Liquid | Food Grade | 4800–5400 | 8.34 | \$4,000–$9,000 | SAC, LA, SD → STK, FRS, OAK, SF, LB | 1 | 

## Grain (16)

| ID | Name | Category | Mode | Volume (cu ft) | Bulk Density (lb/cu ft) | Declared Value (USD) | Origin → Dest | Weight | 
| ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | 
| `bulk_yellow_dent_corn_gr` | Bulk Yellow Dent Corn (No. 2) | Bulk Grain | FTL (Dedicated) | 900–1020 | 45 | \$3,800–$5,600 | STK, SAC, FRS → FRS, STK, LA, OAK, LB | 2 | 
| `bulk_hrw_wheat_gr` | Bulk Hard Red Winter Wheat | Bulk Grain | FTL (Dedicated) | 850–960 | 48 | \$4,600–$6,800 | SAC, STK, FRS → OAK, STK, LA, LB, SF | 2 | 
| `bulk_feed_barley_gr` | Bulk Feed Barley | Bulk Grain | FTL (Dedicated) | 950–1180 | 38 | \$3,600–$5,400 | SAC, STK, FRS → FRS, STK, LA, SD | 2 | 
| `bulk_paddy_rice_gr` | Bulk Rough Paddy Rice (Medium Grain) | Bulk Grain | FTL (Dedicated) | 1100–1280 | 36 | \$9,500–$15,500 | SAC, STK → OAK, STK, SF, LB | 2 | 
| `bulk_soybean_meal_gr` | Bulk Soybean Meal (48% Protein) | Feed Ingredients | FTL (Dedicated) | 950–1150 | 40 | \$7,200–$10,800 | STK, OAK, LB → FRS, SAC, STK, LA | 2 | 
| `bulk_ddgs_gr` | Bulk Distillers Dried Grains (DDG's) | Feed Ingredients | FTL (Dedicated) | 1050–1300 | 32 | \$4,200–$6,800 | STK, FRS, SAC → FRS, STK, LA, SD | 2 | 
| `bulk_almond_hulls_gr` | Bulk California Almond Hulls (Dairy Feed) | Ag Byproducts | FTL (Dedicated) | 1200–1440 | 22 | \$2,400–$3,900 | FRS, STK, SAC → FRS, STK, LA, SD | 2 | 
| `bulk_almond_shells_gr` | Bulk Crushed Almond Shells | Ag Byproducts | FTL (Dedicated) | 1200–1440 | 18 | \$1,600–$2,800 | FRS, STK → SAC, STK, OAK, LA | 1 | 
| `bulk_pistachio_hulls_gr` | Bulk Dried Pistachio Hulls | Ag Byproducts | FTL (Dedicated) | 1150–1420 | 24 | \$2,200–$3,600 | FRS → STK, SAC, LA, SD | 1 | 
| `bulk_cottonseed_gr` | Bulk Whole Fuzzy Cottonseed | Feed Ingredients | FTL (Dedicated) | 1150–1420 | 25 | \$5,200–$7,800 | FRS → STK, SAC, LA, SD | 1 | 
| `bulk_alfalfa_pellets_gr` | Bulk Alfalfa Hay Pellets | Feed Ingredients | FTL (Dedicated) | 950–1150 | 39 | \$5,800–$8,600 | SAC, FRS, STK → OAK, LB, LA, SD | 2 | 
| `bulk_rolled_oats_gr` | Bulk Feed-Grade Rolled Oats | Bulk Grain | FTL (Dedicated) | 1150–1420 | 26 | \$4,800–$7,200 | SAC, STK → FRS, LA, OAK, SD | 1 | 
| `bulk_milo_sorghum_gr` | Bulk Milo (Grain Sorghum) | Bulk Grain | FTL (Dedicated) | 880–1020 | 45 | \$4,000–$6,100 | FRS, STK, SAC → FRS, LA, LB, OAK | 1 | 
| `bulk_wheat_middlings_gr` | Bulk Wheat Middlings (Millfeed) | Feed Ingredients | FTL (Dedicated) | 1150–1420 | 25 | \$3,400–$5,200 | STK, OAK, LA, SAC → FRS, STK, SAC, SD | 1 | 
| `bulk_dried_beet_pulp_gr` | Bulk Dried Beet Pulp Pellets | Feed Ingredients | FTL (Dedicated) | 1000–1220 | 36 | \$4,400–$6,900 | FRS, STK → SAC, LA, SD, OAK | 1 | 
| `bulk_canola_meal_gr` | Bulk Canola Meal (High-Protein Feed) | Feed Ingredients | FTL (Dedicated) | 980–1180 | 38 | \$6,400–$9,600 | OAK, STK, LB → FRS, SAC, STK, LA | 1 | 
