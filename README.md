# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V5.7.5**（界面徽章显示大版本 **`V5`**）。

## 1. 项目介绍

Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Operations、Fleet、Maintenance、Wash、Dealer、Settings** 六大核心模块与顶栏全局仿真时钟展开，基于加州 8 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`、`LB`、`OAK`、`STK`，默认总部 `LA`）与已核验的双向公路里程矩阵，支持：

* **全局仿真时钟（纯锚点公式）**：默认 **`1x` 实时运行**，固定 365 天无年份日历（`Mon, Jan 1 · HH:MM`，2 月固定 28 天），支持切后台与关闭浏览器后的离线追赶、**Play / Pause**（通用 SVG 图标 + 呼吸指示灯）、倍速切换（`1x / 10x / 60x`），以及统一 **`Skip ▾`** 菜单（`+1h / +4h / +1d / +1w / +1mo / Next Event`，`+1mo` 按下个月同日月末截断）

* **四大挂车类型严格隔离运营**：**Dry Van（干厢）**、**Reefer（冷链，3 档温控独立计费）**、**Food-Grade Tanker（食品级罐车，强制 CIP 洗罐闭环）**、**Grain Hopper（散粮斗车，强制 `Dedicated` 专车运输、无托盘散装 `cu ft` 计量）**

* **真实动态订单池（Load Board）与折叠手动建单**：内置独立货物库 **`data/commodities.json`**（109 种加州真实产业货物），`Operations → Freight Dispatch` 顶部动态维护 **`17–21` 单**实时货源（每 **`15 min`** 保留存活旧单并增量补充（未满上限至少补 `1` 单）、`20–90 min` 随机失效模拟同行抢单，支持多维筛选、`LTL` / `Dedicated` 徽章与一键 **`Accept Load`** 接单并自动生成 `LD-xxxx`；未派单前点 **`Return`** 可退回订单池重新挂牌并随机被抢走，手动建单点 **`Delete`** 则彻底删除）；手动 **`Create Freight Order`** 默认折叠收在订单池下方

* **真实 TMS 4 分组运单与时间窗**：展开手动建单后按 **`1. Load & Equipment → 2. Route → 3. Cargo & Requirements → 4. Schedule / Time Window`** 分组（含默认 **`$1,000`** 的 **`Cargo Value ($)`** 货物价值字段；`Load ID` 改为在 **`Open Freight Orders`** 中行内编辑保存），使用动态星期（`Today` \~ `+7d`）+ 整点（`00:00`–`23:00`）填报 **`Earliest Pickup`** 与 **`Delivery Due`**，支持快捷按钮、必迟到提示、远期锁车提醒（`> 6h`）与实时公路里程提示

* **FMCSA 出车 / 收车双检闭环**：每次 `Freight` / `Reposition` 派单出发前执行 **`Pre-Trip Check`（默认 `15 min`）**、收车后执行 **`Post-Trip Check / DVIR`（默认 `15 min`，不计入订单迟到）**；发车前（`Pre-Trip` 或 `Waiting for Pickup` 阶段）支持整单 **`Cancel Dispatch`** 安全回滚

* **多订单拼箱与高阶路由**：**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**、**Dedicated 专车开关**、**Trailer 预定复用**、**Empty 空挂调配** 与 **Bobtail 单放牵引车**

* **真实重量与里程法规约束**：联邦 **`80,000 lbs` GCWR** 总重限制、侧裙（**Side Skirt**）减重与省油空气动力学加成、**`Day Cab 450 mi` 硬上限**与返程/短途接驳/酒店费规则

* **定时洗罐与外观洗车**：食品级 CIP 洗罐（默认 **`120 min` / `$250`**）与外观 Truck Wash（牵引车 **`30 min` / `$52`**、挂车 **`25 min` / `$35`**）均接入全局时钟，完成后保持锁定等待手动验收放行

* **真实里程表、定时保养与冷机工时**：每次派单结算自动累计牵引车/挂车真实里程（`odometer_miles`）与冷柜 **`TRU` 引擎小时数**（`Chilled`/`Frozen` 100%，`Ambient` 25%）；**Maintenance** 接入全局时钟（牵引车 PM **`180 min / $450`**、挂车 PM **`120 min / $250`**、冷柜独立 **`TRU Service` `120 min / $350`**，均可在 **Settings** 自定义），仅做状态提醒，暂不含故障抛锚或强制锁车；空闲时仍支持 **Side Skirt** 侧裙安装/拆卸

* **Caltrans 校准实时路况与动态调度（V5.0–V5.2）**：内置加州真实曲线有向高速路网（278 节点 / 626 路段 / 20 真实休息站）与每 **15 分钟** 演进的 **Caltrans D7 / PeMS** 校准路况（早晚高峰、周末与路段拥堵聚集）；调度算法直接读取实时路网速度计算时间与 **最多 5 组去重方案卡**（`Max Profit` / `Min Lateness` / `Min Deadhead` / `Fastest Time` / `Shortest Distance`），`Active Dispatches` 实时重算剩余 **ETA** 并在 **`By Tractor`** 展示车辆当前路段与路况（暂不在地图绘制车标）；**V5.3.0** 新增真实 **施工占道（`3–8` 处，锥筒图标、降速保底 `10 mph`、上游拥堵回溢）** 与 **单向封路（`0–2` 处、优先夜间、两真实节点间、前方 `50 mi` 有车保护与 8 城连通性校验，弹窗只显示最终时速与结束时间）**

* **不可变成本利润快照**：历史调度记录、设备位置历史（默认折叠）、洗罐/洗车/保养日志与 JSON 一键导入/导出备份

## 2. 技术架构

* **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）；UI 主版本徽章仅显示大版本（**`V5`**）

* **核心业务与算法**：

  * 纯 **C11**（`core/`）与 JS 引擎（`frontend/js/services/engineService.js`）双端核心规则完全同步（成本、配载、GCWR、Day Cab 450/150/100 mi、Tanker/Wash/Dedicated、Side Skirt、Reefer 3 档染色柴油独立计费与 TRU 工时、Pre-Trip / Post-Trip、单站单次 BOL、`<= 4` 批全排列、365 天日历月末截断、货物价值与里程字段）；预置 Emscripten 编译脚本（`wasm/build.sh`），未编译 `.wasm` 时通过 `frontend/js/adapters/wasmAdapter.js` 无缝切换至 `js-mirror` 模式

  * 大规模订单启发式搜索（DFS / 模拟退火 SA / 多方案候选生成）、Reefer 染色柴油独立扣费、订单时间窗、`Pre-Trip / Post-Trip` 检查与全局时钟在 JS 层运行

* **多线程调度**：`frontend/js/workers/dispatch-worker.js`（防缓存 `?v=5.2.0`，支持实时进度上报与随时 **Stop Optimization** 保留最佳方案）

* **时钟与实时状态**：`frontend/js/services/clockService.js` 提供纯锚点时间推导、周一至周日循环格式化、车头/挂车/订单实时阶段推导与发车前取消判定；主页面采用轻量级 1 秒局部刷新（`js/app.js?v=5.4.0`），不打断表单输入或地图交互

* **数据与持久化**：

  * `database/migrations/` 提供 SQLite 版本化 Schema 与 Migration（`001` / `002`，已通过 Python `sqlite3` 验证）

  * 浏览器开箱使用 `localStorage`（**Schema `v21`**，支持从旧存档无损迁移），并提供一键 JSON 导入/导出备份

  * 所有车辆、配件、TRU 与参数按类别独立存放于 `data/vehicles/`、`data/parts/`、`data/reefer_units/`、`data/commodities.json`

* **地图、路网与里程**：Leaflet + OpenStreetMap（在线自动加载瓦片）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染；内置加州有向高速路网 **`data/roads/states/ca.json`**（**278** 节点 / **626** 条约 `15 mi` 有向路段，预留 6 个跨州接口节点）+ **20 个真实休息站/卡车站**（`data/roads/rest_areas/ca_rest_areas.json`）+ 离线 Dijkstra 路由引擎（`frontend/js/services/roadGraphService.js`）+ 已核验 8 城物流中心公路里程矩阵（严禁静默退化为直线距离）

## 3. 启动方式（严禁直接双击 `file://` 打开）

### macOS 终端启动

```bash
bash start.command                  # 推荐：首次启动自动拉取真实 OSM 高速曲线并对齐休息站；完成后 0 秒跳过
bash start.command --refresh-roads  # 强制从 OpenStreetMap 重新抓取最新高速几何并重新对齐休息站
bash start.command --offline        # 跳过联网检查，完全离线启动
```

* **离线优先机制**：`start.command` 在启动 HTTP 服务前会自动调用 `scripts/fetch_osm_ca_highways.py`（仅用 Python 3 标准库，无额外依赖）。若本地 `data/roads/states/ca.json` 已完成 OSM/OSRM 精修（`geometry_source == "osm_osrm_anchors_v3"`（`113/113` 真实区间全部成功）），则 **0 秒跳过**；若断网、超时或 API 限流，则保留现有本地路网并正常启动，**绝不阻塞游戏**。
* *若希望双击启动且被 Gatekeeper 拦截，运行一次 `xattr -d com.apple.quarantine start.command && chmod +x start.command` 即可。*

### 手动精修高速路网脚本（可选）

```bash
python3 scripts/fetch_osm_ca_highways.py                 # 仅在未精修时执行，否则 0 秒跳过
python3 scripts/fetch_osm_ca_highways.py --force         # 强制重新拉取 OSM 高速曲线并覆盖本地几何
python3 scripts/fetch_osm_ca_highways.py --timeout 20    # 自定义单次 OSRM 走廊请求超时（秒，默认 20）
python3 scripts/fetch_osm_ca_highways.py --skip-snap     # 仅更新高速几何与里程，跳过休息站吸附对齐
python3 scripts/fetch_us_boundaries.py [--force]           # 拉取官方 US Census 5m/20m 州界与国界（首次自动执行）
python3 scripts/build_roads_from_gis.py [--force]          # 直接拉取 Caltrans 官方 SHN_Lines 矢量高速主线（零 OSRM 绕圈 / 零 429，首次自动执行）
```

* **说明**：脚本按加州 30 条高速走廊分段请求 OSRM（主节点 `router.project-osrm.org`，备用 `routing.openstreetmap.de/routed-car`，内置 3 次退避重试、断点续传缓存 `.ca_osrm_cache.json`、失败单段回退与限速保护，实时打印每条高速进度），仅使用 **78 个真实枢纽交叉口锚点**（剔除旧版直线插值 `MP+` 节点，杜绝荒漠土路绕行与掉头三角形），拉取精确单中心线后**重新按 ~`15 mi` 切分双向路段**、重算真实公路 `length_mi`、将 20 个休息站吸附至最近匹配高速边（记录 `snapped_edge_id` 与 `distance_off_road_mi`），并通过原子替换（`.tmp -> os.replace`）写入；若遇断网/超时/SSL 错误则保留本地路网且不错误标记已完成。

### Node.js 启动

```
npm start


```

启动后访问 `http://127.0.0.1:8000/frontend/`（每次更新后建议按 **`Cmd + Shift + R`** 强制刷新）。

## 4. 核心功能说明

### 顶栏全局仿真时钟（Global Simulation Clock）

* 统一置于页面顶栏右侧，在全部 6 个板块中持续可见。

* **纯锚点公式驱动**：只保存 `{ anchor_sim_min, anchor_real_ts, time_scale, is_paused }`，当前游戏时间由 `anchor_sim_min + ((Date.now() - anchor_real_ts) / 60000) * time_scale` 实时算出——无每秒累加误差、切后台与关闭浏览器后重开可自动追赶进度，并内置异常超前时间戳自愈保护。

* **显示与控制**：

  * 固定 365 天无年份日历（2 月固定 28 天），顶栏显示 **`Mon, Jan 1 · HH:MM`**（不含秒）。

  * 左侧圆形状态指示灯：**绿色呼吸** = 运行中，**黄色常亮** = 已暂停。

  * 通用内联 SVG **双竖线（暂停）/ 三角（播放）** 图标按钮。

  * 支持 **`1x / 10x / 60x`** 倍速切换与统一 **`Skip ▾`** 下拉菜单（**`+1h` → `+4h` → `+1d` → `+1w` → `+1mo`** [同日月末截断] → **`Next Event`**）。

### Settings（公司、经济与调度参数）

* 可编辑公司信息（USDOT / KYU 仅作档案字段）、总部枢纽、默认经济与时间参数：

  * **Diesel Price**：默认 **`$6.50 / gal`**（2026-12 加州零售均值）

  * **Driver Cost Per Mile**：默认 **`$0.65 / mi`**

  * **Dry Van Rate**：默认 **`$0.00010 / lb / mi`**

  * **Food-Grade Tanker Rate**：默认 **`$0.00014 / lb / mi`**（约比干厢高 40%）

  * **Reefer Rate**：默认 **`$0.00013 / lb / mi`**（约比干厢高 30%）

  * **Grain Hopper Rate**：默认 **`$0.00011 / lb / mi`**（约比干厢高 10%，参考农业斗车 0–15% 溢价基准）

  * **Reefer Fuel Price**：默认 **`$5.90 / gal`**（冷机专用免税染色柴油 dyed diesel）

  * **Reefer Ambient Burn**：默认 **`0.2 gal / hr`**（`Ambient` 间歇启停油耗；`Chilled` / `Frozen` 按冷机额定油耗计算）

  * **Fallback Avg Speed**：默认 **`45 mph`**（**仅作离线备用**：当离线高速路网不可用时兜底；正常调度直接使用各路段限速与实时路况速度，加州法定卡车限速 `55 mph` / CVC 22406）

  * **Day Cab 策略**：硬上限 **`450 mi`**、过夜酒店费 **`$150/晚`**、货运返程 Bobtail 阈值 **`150 mi`**、手动调车短途接驳阈值 **`100 mi`**（`$2.00/mi`，封顶 `$150`）；闭环与 `Sleeper` 始终 `$0`

  * **Late Penalty**：默认 **`$300 / Late Order`**（从净利润扣除并单独展示，`0` 可关闭）

  * **Pre-Trip Check**：默认 **`15 min`**（FMCSA 出车前安全检查，每次派单开始执行一次，`0` 可关闭）

  * **Post-Trip Check**：默认 **`15 min`**（FMCSA DVIR 收车后检查，每次派单最后一段结束后执行一次，**不影响订单迟到判定**，`0` 可关闭）

  * **Drop & Hook Time**：默认 **`15 min`**（预装完成且车头晚到时的进场挂车耗时）

  * **Fixed Dock Time**：默认 **`15 min / stop`**（同站多单只收 1 次）

  * **Pallet Service Rate**：默认 **`2 min / pallet`**（叉车装卸效率，`0` 可关闭）

  * **Liquid Pump Rate**：默认 **`100 GPM`**（食品级罐车装卸泵速）

  * **Tank Washout Duration / Cost**：默认 **`120 min` / `$250`**（食品级 CIP 洗罐，参考美区 `$150–$400`，`Estimated`）

  * **Tractor Exterior Wash Duration / Cost**：默认 **`30 min` / `$52`**（外观洗车，参考 Blue Beacon 公开价目表及排队耗时，`Estimated`）

  * **Trailer Exterior Wash Duration / Cost**：默认 **`25 min` / `$35`**（外观冲洗耗时与费用，`Estimated`）

* 修改默认参数不会影响已保存的历史调度快照。

### Dealer（车辆目录、分类筛选、冷机选配与配件商城）

* 顶部提供 **`Vehicles`** 与 **`Parts & Accessories`** 两个子板块；**`Vehicles`** 按类型分组（`Tractors · Day Cab`、`Tractors · Sleeper`、`Trailers · Dry Van`、`Trailers · Reefer`、`Trailers · Tanker`、`Trailers · Grain`，组内按年份倒序），并支持**按类型筛选、按品牌筛选与关键词搜索**（匹配车型/年份/品牌/发动机）。

* 车型与配件参数统一采用**新车 MSRP 口径**并标注来源置信度（`Verified` / `Estimated` / `User Defined`）；**每张卡片标题栏直接展示售价徽章**（冷链挂车随所选冷机显示含冷机总价 `MSRP (w/ TRU)`，`Combined Summary` 默认折叠）；支持展开参数表与 **Acquire to HQ** 购置到总部。

* **内置 18 款车型**（冷链挂车购置时可选配 **`Thermo King Precedent S-600`** 或 **`Carrier Transicold X4 7500`**；新存档默认首发牵引车为 `2003 International 9100i (Day Cab)`）：

| 类别 | 年代 | 品牌 | 型号 |
|---|---|---|---|
| Tractor · Day Cab | 2026 | Freightliner | Cascadia 116/126 (Day Cab · Gen 5) |
| Tractor · Day Cab | 2018 | Freightliner | Cascadia (Day Cab) |
| Tractor · Day Cab | 2017 | Kenworth | T680 (Day Cab) |
| Tractor · Day Cab | 2012 | Freightliner | Cascadia 125 (Day Cab) |
| Tractor · Day Cab | 2003 | International | 9100i (Day Cab) |
| Tractor · Sleeper | 2026 | Freightliner | Cascadia 126 (72" Sleeper · Gen 5) |
| Tractor · Sleeper | 2018 | Freightliner | Cascadia 126 (72" Sleeper) |
| Tractor · Sleeper | 2017 | Kenworth | T680 (76" Sleeper) |
| Tractor · Sleeper | 2016 | Freightliner | Cascadia Evolution (72" Sleeper) |
| Tractor · Sleeper | 2012 | Freightliner | Cascadia 125 (72" Sleeper) |
| Trailer · Dry Van | 2020 | Utility Trailer | 4000D-X Composite (53 ft Dry Van) |
| Trailer · Dry Van | 2018 | Wabash | DuraPlate (53 ft Dry Van) |
| Trailer · Reefer | 2022 | Utility Trailer | 3000R (53 ft Reefer) |
| Trailer · Reefer | 2022 | Wabash | ArcticLite (53 ft Reefer) |
| Trailer · Tanker | 2022 | Wabash | Brenner 6500 gal (3A Sanitary) |
| Trailer · Tanker | 2021 | Polar | 3A Sanitary 7000 gal (Single Comp) |
| Trailer · Grain | 2017 | Wilson Trailer | Pacesetter 41 ft (Grain Hopper) |
| Trailer · Grain | 2017 | Wilson Trailer | Pacesetter 50 ft DWH-600 (Grain Hopper) |

* **配件商城（3 款侧裙，`data/parts/`）**：**Wabash DuraPlate AeroSkirt (53 ft)**（`$1,200`）、**Wabash AeroSkirt CX (53 ft)**（`$1,400`）与 **Transtex EDGE Skirt**（`$750`）。

### Fleet（车队与配件库存）

* 提供 **`Vehicles`** 与 **`Parts Inventory`** 两个子板块，按 `TRACTOR` / `TRAILER` 分组并按 `Unit #` 自然排序，显示 `Day Cab` / `Sleeper`、`Dry Van` / `Reefer` / `Tanker` / `Grain`、冷机型号、绿色 **`Skirted`** 徽章与罐车 **`Clean` / `Dirty`** 标签。

* **实时动态状态**（纯函数推导，不每秒写 `localStorage`）：

  * **在途调度**：`Pre-Trip Check · XX%` → `Driving (LA → SD) · XX%` → 装卸期间仅对应 **Trailer** 显示 `Loading` / `Unloading`、配套 **Tractor** 显示 **`Waiting (TERM)`** → 末段结束后 **`Post-Trip Check · XX%`**。

  * **洗罐 / 外观洗车**：入湾后显示 **`Waiting to Wash`** → 开始清洗后显示 **`Washing · XX%`** → 完成后显示 **`Wash Complete`**（食品罐 CIP 洗罐显示 **`Wash Complete · Clean`**）。

* 独立 **`Odometer / TRU`** 列三行展示：**`Since PM: X mi`**、**`Total: Y mi`**，冷链挂车额外显示第三行 **`TRU: Z hrs`**。

* 支持行内修改 **`Unit #`（Save #）** 与归档设备；禁用自由瞬移改位置；**`Equipment Location History (N)`** 默认折叠（原生 `<details>`）。

### Wash（洗车与食品级洗罐中心）

* 提供 **`Tank Washout (Interior)`** 与 **`Truck Wash (Exterior)`** 两个子板块，共用同一套定时状态流（`Waiting to Wash` → `Washing · XX%` → `Wash Complete · Ready to Release`），进行中隐藏开始按钮并禁用 **`Remove`**，完成后需手动点击 **`Remove`** 验收放行。

* **食品级罐车认证洗罐站**：仅限 **`LA`、`FRS`、`LB`、`OAK`、`STK`** 5 个认证站点支持内部 CIP 洗罐；罐车完成一次 `Loaded` 货运后自动标为 **`Dirty`**，未洗净前禁止接下一单。

* **普通外观洗车（Truck Wash）**：全 8 个站点可用（牵引车 **`30 min` / `$52`**、挂车 **`25 min` / `$35`**）；**外观洗车不会清除罐车内部的 `Dirty` 标识**。

### Maintenance（定时保养、冷机检修与侧裙改装）

* 支持将空闲设备移入维护区（锁定不可调度、不可归档、不可进洗车间），并与 `Wash` 统一采用全局时钟定时状态流（`Waiting for Service` → `Servicing · XX%` → `Complete · Ready to Release`），完成后需手动点击 **`Remove`** 放行。

* **牵引车 PM**（默认 **`180 min / $450`**，`15k/20k mi` 提醒）、**挂车 PM**（默认 **`120 min / $250`**，`20k/25k mi` 提醒）与冷链挂车独立 **`TRU Service`**（默认 **`120 min / $350`**，`1,000/1,250 hrs` 提醒），均可在 **Settings** 自定义；当前版本仅作信息提示，暂不含故障抛锚或强制锁车。

* 支持为进入维护区的 **Dry Van / Reefer** 安装或拆卸库存中的 **Side Skirt（侧裙）**，安装后实时扣减挂车可用载重并提升空/重驶 MPG，卸载后部件退回 **`Parts Inventory`**。

### Operations（三板块调度中心）

顶部为 **Lower 48 / 加州 8 城物流中心地图**（含 **278** 节点 / **626** 条高速有向路段与 **20** 个可点击查看详情的真实休息站/卡车站；后台预留车辆沿路网定位接口，暂不在地图绘制车标；采用轻度去饱和 OSM 底图（保留高速与普通道路层级区分） + 深色细描边突出 **15 分钟实时路况**（绿 `clear 1.0x` / 黄 `slow 0.65x` / 红 `congested 0.35x`，`zoom >= 12` 自动分解为双线并排显示双向独立路况，`zoom <= 11` 合并为单线显示最差路况，地图缩放限定 `maxZoom: 15` 保证全州与城市级调度视角整洁，合并共线重合高速最多仅绘 2 条并行线、弹窗保留全部高速编号，右下角附实时图例）+ 固定 3 按钮模式切换：**`Freight Dispatch`** / **`Equipment Repositioning`** / **`Active Dispatches (N)`**。

#### 模式一：Freight Dispatch（订单池与货运优化调度）

* **动态 Load Board（实时订单池）**：位于手动建单上方，依托 **`data/commodities.json`**（109 种加州真实货物：干厢 / 冷链 / 食品级罐车 / 散粮斗车）按站点产业特色动态生成 **`17–21` 单**货源；每 **`15 min`** 补充、**`20–90 min`** 随机失效（固定 `380px` 吸顶滚动窗口查看，前台仅显示距装货时间 **`Pickup In`**，隐藏真实失效时间模拟同行随时抢单，且暂停刷新页面不洗牌）；`Earliest Pickup` 落在未来 **`3h`** 内、`Delivery Due` 至少比物理极限多 **`+1h`**；支持按 `Origin` / `Destination` / `Trailer Type` / `Temp Mode` / `Sort` 筛选，点击 **`Accept Load`** 二次校验后转入 `Open Freight Orders` 并自动分配 `LD-xxxx`。

* **真实 TMS 4 分组手动建单（默认折叠）**：

  1. **`1. Load & Equipment`**：先选 **`Trailer Type`**（`Tanker` 时同栏显示 **`Tanker Subtype`**）、`Commodity`（自动分配唯一 `LD-xxxx`，可在 **`Open Freight Orders`** 行内修改 `Load ID`）；

  2. **`2. Route`**：起止站点并实时显示公路里程（如 `120.8 mi highway`）；

  3. **`3. Cargo & Requirements`**：按车型动态切换重量、体积/托盘或加仑数（`Grain` 自动隐藏托盘与拼箱选项，强制 `Dedicated`）、冷链温控（`Chilled` / `Frozen` / `Ambient`）、**`Cargo Value ($)`**（默认 `$1,000`）、`Allow Consolidation` 拼箱开关；完整 109 种货物清单见 **`project-docs/COMMODITIES_CATALOG.md`**；

  4. **`4. Schedule / Time Window`**：动态星期（`Today` \~ `+7d`）+ 整点（`00:00`–`23:00`）填写 **`Earliest Pickup`** 与 **`Delivery Due`**（含 `+4h / +12h / +24h / +48h` 快捷按钮），实时提示预计迟到与 **`> 6h`** 远期锁车。

* **物理与法规约束**：校验容积、托盘、结构载重、联邦 `80,000 lbs` GCWR、`Day Cab 450 mi` 硬上限与返程/酒店规则；自动标记物理不可行订单（**`Recommended to Reject`**）。

* **多方案对比与绝对时间预览**：接入实时路网 `roadGraph`（油费/工资保留真实公路里程，行驶耗时使用实时路况 Dijkstra）并提供最多 **5 组去重方案卡**切换（`Max Profit` / `Min Lateness` / `Min Deadhead` / `Fastest Time` / `Shortest Distance`，重合方案自动合并标签）；预览摘要栏显示 **`Planned at Mon · HH:MM`** 徽章；三张联动表（**`Order Dispatch Schedule`** 的 **`Load → Delivered`**、**`Tractor Movement Schedule`**、**`Tractor Terminal Stop & Wait Schedule`**）全部以 **`Mon–Sun · HH:MM`** 展示，并完整拆出 **`Pre-Trip`**、**`Wait for Pickup`**、装卸与 **`Post-Trip`** 行。

* **实时时钟重校验**：点击 **`Start Dispatch`** 时自动检查时间漂移、已过期订单及 `> 6h` 远期锁车，确认后重锚定至当前 `sim_time_min`，仅锁定分配的车辆/挂车/订单，支持**多轮并发调度**。

#### 模式二：Equipment Repositioning（手动空车/空挂调车）

* 支持一条或多条 **`Bobtail`** 或 **`Empty`** 调车任务，自动校验牵引车与同站可用挂车位置及 `Day Cab` 规则，计入 **`Pre-Trip / Post-Trip Check`**，预览成本后点击 **`Start Reposition`** 进入 `Active Dispatches`。

#### 模式三：Active Dispatches (N)（进行中调度监控）

* 展示所有进行中的 **`Freight`** 与 **`Reposition`** 方案卡片，顶部显示计划编号、类型徽章、阶段汇总、总进度条与最终 ETA。

* **`Cancel Dispatch`**：当方案仍处于 **`Pre-Trip Check`** 或 **`Waiting for Pickup`**（尚未开始装货或发车）时，卡片提供整单取消按钮，安全释放车辆并将订单退回 `Open`。

* **`Freight` 卡片**提供 **`By Tractor | By Order`** 切换键（默认 `By Tractor`）：`By Tractor` 行内实时显示当前行驶路段与路况（如 `I-5 NB · Clear · ~55 mph`）；`By Order` 展示 **`Commodity`**、按车型区分的 **`Detail`**（Tanker 不显示托盘数）、路线、实时状态、进度 `%` 与 **每 15 分钟随路况动态重算的 ETA vs Deadline**；`Reposition` 卡片不含 `Orders` 列。

* 任一方案全部航段及收车检查结束后自动幂等结算，历史列表默认折叠（原生 `<details>`）。

### 预留扩展字段（暂未启用，默认 `0` / `null` / `false`）

* `enable_hos`、`service_minutes`、`available_at_min`、`hos_drive_used_min`、`rest_until_min`（用于后续驾驶员工时 HOS 扩展）。

## 5. 测试命令

```
npm run test:c    # 编译并运行纯 C11 核心单元测试（当前 16/16 通过，gcc -std=c11 -O2 -Wall -Wextra -Werror 0 警告）
npm test          # 运行 JS 集成测试套件（当前 51/51 通过，覆盖 V1–V4.11 全部核心流程、订单池、日历时钟、保养工时、散粮斗车、Dealer 筛选、PDP 链式调配与双检洗车/洗罐）
npm run test:db   # 运行 SQLite Migration 001/002 UP/DOWN 与约束测试


```

## 6. 已知限制

1. 未预编译 `wasm/trucking_core.wasm`（当前环境未安装 Emscripten `emsdk`）；前端使用 `js-mirror` 模式。

2. 浏览器内暂未内置 `@sqlite.org/sqlite-wasm` 二进制包；SQLite 表结构与迁移已通过 Python `sqlite3` 验证。

3. 目前尚未接入公司总现金余额账本（洗罐费、洗车费与调度利润作为不可变记录保存），订单池运价暂固定按 Settings 费率计算（尚未接入季节与市场波动）；地图暂不绘制车辆实时移动动画；暂未启用驾驶员工时（HOS）。