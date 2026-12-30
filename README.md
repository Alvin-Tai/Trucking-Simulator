# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V6.4.0**（界面徽章显示大版本 **`V5`**）。

## 1. 项目介绍

Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Operations、Weather、Calendar、Fleet、Maintenance、Wash、Dealer、Settings** 八大核心模块与顶栏全局仿真时钟展开，基于加州 8 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`、`LB`、`OAK`、`STK`，默认总部 `LA`）与加州有向高速路网（**496** 节点 / **1,076** 条约 `10 mi` 有向路段），支持：

* **全局仿真时钟（纯锚点公式）**：默认 **`1x` 实时运行**，固定 365 天无年份日历（`Mon, Jan 1 · HH:MM`，2 月固定 28 天），支持切后台与关闭浏览器后的离线追赶、**Play / Pause**（通用 SVG 图标 + 呼吸指示灯）、倍速切换（`1x / 10x / 60x`），以及统一 **`Skip ▾`** 菜单（`+1h / +4h / +1d / +1w / +1mo / Next Event`，`+1mo` 按下个月同日月末截断）

* **四大挂车类型严格隔离运营**：**Dry Van（干厢）**、**Reefer（冷链，3 档温控独立计费）**、**Food-Grade Tanker（食品级罐车，强制 CIP 洗罐闭环）**、**Grain Hopper（散粮斗车，强制 `Dedicated` 专车运输、无托盘散装 `cu ft` 计量）**

* **真实动态订单池（Load Board）与折叠手动建单**：内置独立货物库 **`data/commodities.json`**（**128 种**加州真实产业货物，含 15 种支持 `LTL / FTL` 双级切换货物、应季果蔬与节日限定货源；详见 `COMMODITIES_CATALOG.md`），`Operations → Freight Dispatch` 顶部动态维护 **`17–21` 单**实时货源（每 **`15 min`** 保留存活旧单并增量补充，`20–90 min` 随机失效模拟同行抢单，支持多维筛选、`LTL` / `Dedicated` 徽章与一键 **`Accept Load`** 接单并自动生成 `LD-xxxx`；未派单前点 **`Return`** 可退回订单池，手动建单点 **`Delete`** 则彻底删除）；手动 **`Create Freight Order`** 默认折叠收在订单池下方

* **真实 TMS 4 分组运单与时间窗**：按 **`1. Load & Equipment → 2. Route → 3. Cargo & Requirements → 4. Schedule / Time Window`** 分组（含默认 **`$1,000`** 的 **`Cargo Value ($)`** 货物价值字段；`Load ID` 在 **`Open Freight Orders`** 中行内编辑保存），使用动态星期（`Today` \~ `+7d`）+ 整点（`00:00`–`23:00`）填报 **`Earliest Pickup`** 与 **`Delivery Due`**，支持快捷按钮、必迟到提示、远期锁车提醒（`> 6h`）与实时公路里程提示

* **FMCSA 出车 / 收车双检闭环**：每次 `Freight` / `Reposition` 派单出发前执行 **`Pre-Trip Check`（默认 `15 min`）**、收车后执行 **`Post-Trip Check / DVIR`（默认 `15 min`，不计入订单迟到）**；发车前（`Pre-Trip` 或 `Waiting for Pickup` 阶段）支持整单 **`Cancel Dispatch`** 安全回滚

* **多订单拼箱与高阶路由**：**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**、**Dedicated 专车开关**、**Trailer 预定复用**、**Empty 空挂调配** 与 **Bobtail 单放牵引车**

* **真实重量与里程法规约束**：联邦 **`80,000 lbs` GCWR** 总重限制、侧裙（**Side Skirt**）减重与省油空气动力学加成、**`Day Cab 450 mi` 硬上限**与返程/短途接驳/酒店费规则

* **定时洗罐与外观洗车**：食品级 CIP 洗罐（默认 **`120 min` / `$250`**）与外观 Truck Wash（牵引车 **`30 min` / `$52`**、挂车 **`25 min` / `$35`**）均接入全局时钟，完成后保持锁定等待手动验收放行

* **真实里程表、定时保养与冷机工时**：每次派单结算自动累计牵引车/挂车真实里程（`odometer_miles`）与冷柜 **`TRU` 引擎小时数**（`Chilled`/`Frozen` 100%，`Ambient` 25%）；**Maintenance** 接入全局时钟（按美国 Class 8 现实标准默认：**牵引车 PM** `25,000 mi` 预警 / `30,000 mi` 超期、`180 min / $450`；**挂车 PM** `30,000 mi` 预警 / `40,000 mi` 超期、`120 min / $250`；**冷柜独立 `TRU Service`** `1,500 hrs` 预警 / `2,000 hrs` 超期、`120 min / $350`，均可在 **Settings** 自定义），仅做状态提醒；空闲时支持 **Side Skirt** 侧裙安装/拆卸

* **解耦两层高精高速路网 + 实时交通与施工（V5.0–V5.8）**：
  * **逻辑路网层**（`data/roads/states/ca.json`）：**496** 节点 / **1030** 条约 `10 mi` 真实里程有向边（含南加货运走廊 `I-110`、`SR-47`、`SR-22`、`SR-57` 与 `I-10` 圣塔莫尼卡段，以及 6 个跨州 `BORDER_*` 接口节点）+ **20 个真实休息站/卡车站**，驱动 Dijkstra 动态寻路、实时 ETA 与绕行。
  * **纯官方视觉渲染层**（`data/roads/states/ca_render.json`）：直接拉取 **USDOT BTS NTAD National Highway System (NHS)** 官方矢量折线（含 Caltrans `SHS_<num>` `ROUTEID` 匹配），前端配合 **`preferCanvas: true` + `L.canvas({ tolerance: 8 })`**、全缩放级别 **双向双线渲染**（右行偏移模拟真实双向车道）、独立 **`L.svg({ pane: 'markersTopPane' })`** 顶层标记层，以及最高优先级 **`hqTopPane`（`zIndex: 680`）** 确保 **HQ 总部标记永远不被任何元素遮挡**、圆头接缝平滑、同公路悬空小缺口自动桥接（`WeakMap` 缓存），以及 **立交桥端点越界校验**（确保封路与拥堵绝不溢出到两端的立交桥外）。
  * **实时路况与施工**：每 **10 分钟** 演进的 **Caltrans D7 / PeMS** 校准路况（早晚高峰、周五加重、周末午后、热点高速与南加瓶颈节点）、**施工占道（`3–8` 处，锥筒图标、降速保底 `10 mph`、上游拥堵回溢）** 与 **单向封路（`0–2` 处、优先夜间、前方 `50 mi` 有车保护与 8 城连通性校验）**。

* **四季、节日日历与动态运价（V6.0）**：
  * **四季与月份行情**：顶栏实时显示季节徽章与市场提示（`Post-holiday lull`、`Slowest freight month` 等），月度运价倍率 `0.90x–1.18x`（保底 `0.90x`），Load Board 统一以同色 **`Rate -10%` / `Rate +18%`** 格式展示。
  * **20 个年度循环节日/事件**：内置 **Calendar** 标签页（`Sun–Sat` 星期日开头、支持 `2 年` 预览、节日全称、`Holiday` / `Event` / `Observance` 分类徽章、当季果蔬 `In-Season Produce` 与简洁说明）；包含农历新年、复活节、独立日、感恩节、圣诞节及 **NTDAW（美国全国卡车司机感谢周）** 顶栏横幅。

* **10 大微气候区天气系统与专用地图（V6.1）**：
  * 将加州划分为 **10 个非重叠连续微气候区**（`north_coast`、`north_interior`、`sierra_north`、`bay_area`、`sac_valley`、`central_coast`、`san_joaquin`、`sierra_south`、`socal_coast`、`desert_passes`），按冬/春/夏/秋真实概率与 `°F` 温区运行（冬季山区降雪/暴风雪、谷地浓雾 Tule Fog、夏季沙漠沙尘暴）。
  * **Weather** 专用地图支持滚轮缩放与高对比度上色（降雪 `#3b82f6`、暴风雪 `#4338ca`、浓雾 `#475569`），点击任意区域多边形或温度标签在下方显示单张 **Forecast Card**（无速度倍率干扰）。
  * 天气与交通语义彻底解耦（天气 **`Sunny`** / 交通 **`Free Flow`**），实时影响路段速度、封路与 Dijkstra 路由 ETA；运营地图路段弹窗第一行与 `By Tractor` 在途状态栏同步显示当前天气（不含温度）。

* **天气联动 NPC 交通事故与自动封路处理（V6.2）**：
  * 按 **FHWA / NHTSA** 真实高速暴露量校准事故率（城市路段 `2.5x`、早晚高峰 `1.8x`、天气风险 `1.0x–4.8x`），**玩家车辆 100% 免疫事故**；分级覆盖 **`Minor`**（`0.78x`）、**`Major`**（`0.45x` + 回堵）与 **`Severe`**（单向全封 + 回堵），运营地图以**红色警示三角图标**区分于施工橙色锥桶。
  * 在途车辆遇到封路时，系统每 15 分钟自动评估最优现实方案并发送**一次性非阻塞顶部提示**：已在封路路段内进入 **`Trapped`**，前方遇到封路则对比绕行 ETA 与等待 ETA 自动进入 **`Detouring`**（保留 `Driving` 并新增 `Detouring` 徽章）或 **`Holding`**（替换原 `Driving` 徽章）。

* **不可变成本利润快照**：历史调度记录、设备位置历史（默认折叠）、洗罐/洗车/保养日志与 JSON 一键导入/导出备份

## 2. 技术架构

* **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）；UI 主版本徽章仅显示大版本（**`V5`**）；主入口 `js/app.js?v=6.2.4`

* **核心业务与算法**：
  * **JS 主引擎**（`frontend/js/services/engineService.js`）：运行完整 **`V5.8.0`** 逻辑，包括大规模订单启发式搜索（DFS / 模拟退火 SA / 最多 5 组去重方案卡）、Load Board 动态货源、Grain Hopper 散粮计量、Reefer 染色柴油独立扣费、订单时间窗、`Pre-Trip / Post-Trip` 检查与实时路网 ETA。
  * **C11 核心库**（`core/`）：已同步至 **`V6.2.4`** 核心规则（含 Grain 散装约束、路网有效车速、季节倍率与 `0.90x` 保底、Class 8 真实 PM 默认值、FHWA 天气事故风险、自动封路决策与非对称昼夜温差曲线）（成本、配载、GCWR、Day Cab 450/150/100 mi、Tanker/Wash/Dedicated、Side Skirt、Reefer 3 档与 TRU 工时、Pre-Trip / Post-Trip、单站单次 BOL、`<= 4` 批全排列、365 天日历、货物价值与里程字段）；预置 Emscripten 编译脚本（`wasm/build.sh`），未编译 `.wasm` 时由 `wasmAdapter.js` 无缝运行于 `js-mirror` 模式。

* **多线程调度**：`frontend/js/workers/dispatch-worker.js`（支持实时进度上报与随时 **Stop Optimization** 保留最佳方案）

* **时钟与实时状态**：`frontend/js/services/clockService.js` 提供纯锚点时间推导、周一至周日循环格式化、设备与订单实时阶段推导；主页面采用轻量级 1 秒局部刷新，不打断表单输入或地图交互

* **数据与持久化**：
  * `database/migrations/` 提供 SQLite 版本化 Schema 与 Migration（`001` / `002`，已通过 Python `sqlite3` 验证）
  * 浏览器开箱使用 `localStorage`（**Schema `v21`**，支持从旧存档无损迁移），并提供一键 JSON 导入/导出备份
  * 所有车辆、配件、TRU 与货物按类别独立存放于 `data/vehicles/`、`data/parts/`、`data/reefer_units/`、`data/commodities.json`

* **地图、路网与里程**：Leaflet + OpenStreetMap（轻度去饱和底图，`maxZoom: 15`）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染（`scripts/fetch_us_boundaries.py`）；`ca.json` 逻辑图 + `ca_render.json` 官方渲染层彻底解耦；`data/mileage_ca_matrix.json` 仅作大规模调度搜索初筛的 `O(1)` 基准距离查表与离线兜底

## 3. 启动方式（严禁直接双击 `file://` 打开）

### macOS 终端启动

```bash
bash start.command                  # 推荐：首次启动自动拉取 US Census 州界与 USDOT NHS 官方渲染层；完成后 0 秒跳过
bash start.command --refresh-roads  # 强制重新拉取最新州界与 USDOT NHS 高速渲染层
bash start.command --offline        # 跳过联网检查，完全离线启动
```

* **离线优先机制**：`start.command` 启动前自动调用 `scripts/fetch_us_boundaries.py` 与 `scripts/build_roads_from_gis.py`（仅用 Python 3 标准库，无额外依赖）。`ca_render.json` 生成完成后带 `source="usdot_nhs_render_v574"` 标记，后续启动 **0 秒跳过**；若断网或超时则保留本地数据并正常启动，**绝不阻塞游戏**。
* *若双击启动被 Gatekeeper 拦截，运行一次 `xattr -d com.apple.quarantine start.command && chmod +x start.command` 即可。*

### 手动更新地图数据脚本（可选）

```bash
python3 scripts/fetch_us_boundaries.py [--force]    # 拉取官方 US Census 5m/20m 州界与国界
python3 scripts/build_roads_from_gis.py [--force]   # 拉取 USDOT BTS NTAD NHS 官方高速折线 -> data/roads/states/ca_render.json
```

* *注：`scripts/` 下若仍保留早期 OSM/OSRM 遗留脚本（`fetch_osm_ca_highways.py`、`verify_and_snap_anchors.py`、`build_ca_road_graph.py`），可安全删除，日常启动不再使用。*

### Node.js 启动

```bash
npm start
```

启动后访问 `http://127.0.0.1:8000/frontend/`（每次更新后建议按 **`Cmd + Shift + R`** 强制刷新）。

## 4. 核心功能说明

### 顶栏全局仿真时钟（Global Simulation Clock）

* 统一置于页面顶栏右侧，在全部 6 个板块持续可见。
* **纯锚点公式驱动**：只保存 `{ anchor_sim_min, anchor_real_ts, time_scale, is_paused }`，无每秒累加误差、切后台与关闭浏览器后重开可自动追赶进度。
* **显示与控制**：固定 365 天无年份日历（`Mon, Jan 1 · HH:MM`）、呼吸状态灯（绿运行 / 黄暂停）、SVG 播放/暂停按钮、`1x / 10x / 60x` 倍速与 `Skip ▾` 下拉（`+1h / +4h / +1d / +1w / +1mo / Next Event`）。

### Settings（公司、经济与调度参数）

* **Diesel Price**：默认 **`$6.50 / gal`**
* **Driver Cost Per Mile**：默认 **`$0.65 / mi`**
* **基础运价费率**：Dry Van **`$0.00010`** · Tanker **`$0.00014`** · Reefer **`$0.00013`** · Grain Hopper **`$0.00011`**（`/ lb / mi`）
* **Reefer Fuel Price / Ambient Burn**：默认 **`$5.90 / gal`**（免税染色柴油）/ **`0.2 gal / hr`**
* **Fallback Avg Speed**：默认 **`45 mph`**（仅离线兜底；正常调度读取 `ca.json` 限速与实时路况速度，加州卡车限速 `55 mph`）
* **Day Cab 策略**：硬上限 **`450 mi`**、过夜酒店费 **`$150/晚`**、返程 Bobtail 阈值 **`150 mi`**、手动调车短途接驳阈值 **`100 mi`**
* **Late Penalty / 检查 / 装卸**：迟到罚金 **`$300`**、`Pre-Trip` / `Post-Trip` 各 **`15 min`**、`Drop & Hook` **`15 min`**、`Fixed Dock` **`15 min / stop`**、`Pallet` **`2 min / pallet`**、`Liquid Pump` **`100 GPM`**
* **洗罐 / 洗车 / 保养**：CIP 洗罐 **`120 min / $250`**、牵引车外观洗车 **`30 min / $52`**、挂车外观洗车 **`25 min / $35`**、牵引车 PM **`180 min / $450`**、挂车 PM **`120 min / $250`**、冷机 `TRU Service` **`120 min / $350`**

### Dealer（车辆目录、筛选、冷机选配与配件商城）

* 提供 **`Vehicles`**（按类别分组、品牌筛选与关键词搜索，内置 **18 款车型**，含 `2026 Freightliner Cascadia Gen 5`、`2003 International 9100i`、`Polar 3A Sanitary 7000 gal`、`Wilson Pacesetter Grain Hopper` 等；冷柜可选配 **`Thermo King Precedent S-600`** 或 **`Carrier Transicold X4 7500`**）与 **`Parts & Accessories`**（3 款侧裙）。

### Fleet（车队与配件库存）

* 按 `TRACTOR` / `TRAILER` 分组显示车型、冷机型号、`Skirted`、`Clean / Dirty`、实时动态状态与独立 **`Odometer / TRU`** 列；支持行内修改 **`Unit #`** 与归档；位置历史默认折叠。

### Wash & Maintenance（定时洗车 / CIP 洗罐 / 保养 / 侧裙改装）

* 共用全局时钟定时状态流，进行中锁定，完成后需手动 **`Remove`** 放行。
* **食品级 CIP 洗罐**：仅限 **`LA`、`FRS`、`LB`、`OAK`、`STK`** 5 个认证站；外观洗车全 8 站可用，且不会清除罐车内部 `Dirty` 标识。
* **Maintenance**：牵引车 PM（`15k/20k mi` 提醒）、挂车 PM（`20k/25k mi` 提醒）、冷机 `TRU Service`（`1,000/1,250 hrs` 提醒），支持侧裙安装/拆卸。

### Operations（三板块调度中心）

* **实时交通地图**：展示 **496 节点 / 1030 路段** 的真实高速曲线与 **20 个休息站/卡车站**，支持 **`zoom >= 12` 双向双线拆分**、**点击公路查看双向实时路况与里程**、**施工锥筒与单向封路图标**、右下角实时图例。
* **Freight Dispatch**：顶部 **`17–21` 单**动态 Load Board + 折叠 TMS 4 分组手动建单，Dijkstra 实时路网算路并输出最多 **5 组去重方案卡**（`Max Profit` / `Min Lateness` / `Min Deadhead` / `Fastest Time` / `Shortest Distance`）与三张联动时间表。
* **Equipment Repositioning**：支持一条或多条 `Bobtail` / `Empty` 调车任务，校验同站挂车与 `Day Cab` 规则。
* **Active Dispatches (N)**：支持 **`By Tractor | By Order`** 切换、发车前 **`Cancel Dispatch`** 安全回滚、每 **10 分钟** 动态重算 ETA 与车辆所在路段（`I-5 NB · Clear · ~55 mph`）。

### 预留扩展字段（暂未启用）

* `enable_hos`、`service_minutes`、`available_at_min`、`hos_drive_used_min`、`rest_until_min`（用于后续驾驶员工时 HOS 扩展）。

## 5. 测试命令

```bash
npm run test:c    # 编译并运行纯 C11 核心单元测试（16/16 通过，gcc -std=c11 -O2 -Wall -Wextra -lm）
npm test          # 运行 JS 集成测试套件（51/51 通过）
npm run test:db   # 运行 SQLite Migration 001/002 UP/DOWN 与约束测试
```

## 6. 已知限制

1. **C 引擎同步范围**：`core/`（C11）当前同步至 **`V4.7.0`** 核心算法；`V4.8.0` Load Board、`V4.10.0` Grain Hopper 散装计量、`V5.0–V5.8` 实时路网 Dijkstra / 交通 / 施工 / 封路及大规模 SA 启发式搜索目前仅在 JS 层运行；未预编译 `wasm/trucking_core.wasm`，前端使用 `js-mirror` 模式。
2. **浏览器内 SQLite**：暂未内置 `@sqlite.org/sqlite-wasm` 二进制包；SQLite 表结构与迁移已通过 Python `sqlite3` 验证。
3. **尚未接入系统**：公司总现金余额账本、动态季节/市场运价波动、地图实时卡车动画、车辆故障抛锚、驾驶员工时（HOS）、以及邻州路网扩展（`BORDER_*` 6 个接口已预留）。
4. **路网局部延伸**：`ca.json` 中 **`SR-57` 在 `SR-60` 以北至 `I-210`** 暂未建逻辑边（`V5.8.0` 已通过端点越界校验防止封路溢出，后续扩建南加路网时可按需补齐）。

## 四季、节日与动态运价（V6.1.3）
- **四季与月份**：基于现有 365 天无限循环日历（不绑定真实年份），Spring / Summer / Fall / Winter 与 12 个月份独立市场系数（`0.90x–1.18x`），主页时钟旁显示季节徽章。
- **节日与 NTDAW**：内置 20 个节日/节点（含春节 `1/21–2/20` 与复活节 `3/22–4/25` 按年度种子随机落位、NTDAW 9 月第 2 个完整周横幅彩蛋）；新增 **Calendar** 月视图日历板块，可翻月查看季节、节日、拥堵加成与当月应季农产品。
- **货物结构与产季**：共 `128` 种货物（详见英文文档 `docs/commodities_reference.md`）；Dry Van 与 Reefer 均支持 `LTL` / `FTL` / `LTL+FTL` 三种载货类型；农产品区分 `strict_seasonal` 与 `storage_seasonal`，节日货区分 `holiday_only` 与 `holiday_surge`（节前 2 周激活）。
- **基础运价上调与波动**：Dry Van `0.000115` / Grain `0.000125` / Reefer `0.000145` / Tanker `0.000155`（`$/lb·mi`），单笔按月份/旺季/节日系数与 `±10%` 市场波动计算，保底 **`0.90x`**。

## 区域天气与 72 小时预报（V6.1.3）
- 新增 5 大加州气候区（Coastal / Bay Area、Central Valley、Sierra Mountains、Southern Coast / Basin、Mountain Passes & Desert），按季节与 3 小时天气块确定性演进。
- 每条 10 mi 路段自动继承所属气候区天气与速度系数（`×0.55–×1.00`，严重暴风雪/山洪可触发高危走廊 `weather_closed`）。
- 新增 **Weather** 预报标签页（`°F` 温区、未来 3 天预报、预警横幅）及地图半透明天气范围圈与路段弹窗天气详情。
