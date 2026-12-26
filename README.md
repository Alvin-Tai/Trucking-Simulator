# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V4.4.1**（界面徽章显示大版本 **`V4`**）。

## 1. 项目介绍

Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Operations、Fleet、Maintenance、Wash、Dealer、Settings** 六大核心模块与顶栏全局仿真时钟展开，基于加州 7 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`、`LB`、`OAK`，默认总部 `LA`）与已核验的双向公路里程矩阵，支持：

* **全局仿真时钟（纯锚点公式）**：默认 **`1x` 实时运行**，周一到周日循环（`Mon · HH:MM`），支持切后台与关闭浏览器后的离线追赶、**Play / Pause**（通用 SVG 图标 + 呼吸指示灯）、倍速切换（`1x / 10x / 60x`）、`+1h` / `+4h` / **`Next Event`**

* **三大挂车类型严格隔离运营**：**Dry Van（干厢）**、**Reefer（冷链，3 档温控独立计费）**、**Food-Grade Tanker（食品级罐车，强制 CIP 洗罐闭环）**

* **多订单拼箱与高阶路由**：**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**、**Dedicated 专车开关**、**Trailer 预定复用**、**Empty 空挂调配** 与 **Bobtail 单放牵引车**

* **真实重量与里程法规约束**：联邦 **`80,000 lbs` GCWR** 总重限制、侧裙（**Side Skirt**）减重与省油空气动力学加成、**`Day Cab 450 mi` 硬上限**与返程/短途接驳/酒店费规则（已移除旧 300 mi 限制）

* **三板块运营与并发调度**：**Freight Dispatch**（多方案优化调度）、**Equipment Repositioning**（手动空车/空挂调车）与 **`Active Dispatches (N)`**（多轮并发执行、进度条、`By Tractor | By Order` 双视角实时追踪）

* **定时洗罐与外观洗车**：食品级 CIP 洗罐（默认 **`120 min` / `$250`**）与外观 Truck Wash（牵引车 **`30 min` / `$52`**、挂车 **`25 min` / `$35`**）均接入全局时钟，完成后保持锁定等待手动验收放行

* **维护与改装**：**Maintenance** 模块支持常规检修与 **Dry Van / Reefer 侧裙（Side Skirt）安装/拆卸**，配件统一由 **Dealer → Parts & Accessories** 购置入库

* **不可变成本利润快照**：历史调度记录、设备位置历史（默认折叠）、洗罐/保养日志与 JSON 一键导入/导出备份

## 2. 技术架构

* **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）；UI 主版本徽章仅显示大版本（**`V4`**）

* **核心业务与算法**：

  * 纯 **C11**（`core/`）与 JS 引擎（`frontend/js/services/engineService.js`）双端核心规则对齐（成本、配载、GCWR、Day Cab 450/150/100 mi、Tanker/Wash/Dedicated、Side Skirt、Reefer 类型、V3.0 经济优先比较器）；预置 Emscripten 编译脚本（`wasm/build.sh`），未编译 `.wasm` 时通过 `frontend/js/adapters/wasmAdapter.js` 无缝切换至 `js-mirror` 模式

  * 大规模订单启发式搜索（DFS / 模拟退火 SA / 多方案候选生成）、Reefer 染色柴油独立扣费与全局时钟在 JS 层运行

* **多线程调度**：`frontend/js/workers/dispatch-worker.js`（防缓存 `?v=4.4.0`，支持实时进度上报与随时 **Stop Optimization** 保留最佳方案）

* **时钟与实时状态**：`frontend/js/services/clockService.js` 提供纯锚点时间推导、周一至周日循环格式化、车头/挂车/订单实时阶段推导；主页面采用轻量级 1 秒局部刷新（`js/app.js?v=4.4.1`），不打断表单输入或地图交互

* **数据与持久化**：

  * `database/migrations/` 提供 SQLite 版本化 Schema 与 Migration（`001` / `002`，已通过 Python `sqlite3` 验证）

  * 浏览器开箱使用 `localStorage`（**Schema `v17`**，支持从旧存档无损迁移），并提供一键 JSON 导入/导出备份

  * 所有车辆、配件、TRU 与参数按类别独立存放于 `data/vehicles/`、`data/parts/`、`data/reefer_units/`

* **地图与里程**：Leaflet + OpenStreetMap（在线自动加载瓦片）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染 + 本地预置已核验加州 7 城（21 条双向航线）公路里程矩阵（严禁静默退化为直线距离）

## 3. 启动方式（严禁直接双击 `file://` 打开）

### macOS 终端启动

```
bash start.command

```

*若希望双击启动且被 Gatekeeper 拦截，运行一次 `xattr -d com.apple.quarantine start.command && chmod +x start.command` 即可。*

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

  * 日期按 **`Mon`–`Sun` 循环**，顶栏显示 **`Mon · HH:MM`**（不含秒），避免长档期出现 `Day 999`。

  * 左侧圆形状态指示灯：**绿色呼吸** = 运行中，**黄色常亮** = 已暂停。

  * 通用内联 SVG **双竖线（暂停）/ 三角（播放）** 图标按钮。

  * 支持 **`1x / 10x / 60x`** 倍速切换、**`+1h`**、**`+4h`** 与 **`Next Event`**（自动跳转至下一个发车/到站/装卸/洗罐完成时刻）。

### Settings（公司、经济与调度参数）

* 可编辑公司信息（USDOT / KYU 仅作档案字段）、总部枢纽、默认经济与时间参数：

  * **Diesel Price**：默认 **`$6.50 / gal`**（2026-12 加州零售均值）

  * **Driver Cost Per Mile**：默认 **`$0.65 / mi`**

  * **Dry Van Rate**：默认 **`$0.00010 / lb / mi`**

  * **Food-Grade Tanker Rate**：默认 **`$0.00014 / lb / mi`**（约比干厢高 40%）

  * **Reefer Rate**：默认 **`$0.00013 / lb / mi`**（约比干厢高 30%）

  * **Reefer Fuel Price**：默认 **`$5.90 / gal`**（冷机专用免税染色柴油 dyed diesel）

  * **Reefer Ambient Burn**：默认 **`0.2 gal / hr`**（`Ambient` 间歇启停油耗；`Chilled` / `Frozen` 按冷机额定油耗计算）

  * **Average Effective Speed**：默认 **`45 mph`**（基于加州 `55 mph` 法定卡车限速保守折算匝道、坡道与拥堵）

  * **Day Cab 策略（已移除旧 `300 mi` 限制）**：默认硬上限 **`450 mi`**、过夜酒店费 **`$150/晚`**、货运返程 Bobtail 阈值 **`150 mi`**、手动调车短途接驳阈值 **`100 mi`**（`$2.00/mi`，封顶 `$150`）；闭环与 `Sleeper` 始终 `$0`

  * **Late Penalty**：默认 **`$300 / Late Order`**（从净利润扣除并单独展示，`0` 可关闭）

  * **Fixed Dock Time**：默认 **`15 min / stop`**（同站多单只收 1 次）

  * **Pallet Service Rate**：默认 **`2 min / pallet`**（叉车装卸效率，`0` 可关闭）

  * **Drop & Hook Time**：默认 **`15 min`**（预装完成且车头晚到时的进场挂车耗时）

  * **Liquid Pump Rate**：默认 **`100 GPM`**（食品级罐车装卸泵速）

  * **Tank Washout Duration**：默认 **`120 min`**（食品级 CIP 洗罐耗时，含进出场周转，`Estimated`）

  * **Pre-Trip Check**：默认 **`15 min`**（FMCSA 出车前安全检查，每次派单出发前执行一次，`0` 可关闭）

* **Tank Washout Cost**：默认 **`$250`**（食品级 CIP 洗罐费用，参考美区 `$150–$400` 区间，`Estimated`）

* **Tractor Exterior Wash**：默认 **`30 min` / `$52`**（参考 Blue Beacon 2026 公开价目表及全美排队耗时，`Estimated`）

* **Trailer Exterior Wash**：默认 **`25 min` / `$35`**（外观冲洗耗时与费用，`Estimated`）

* 修改默认参数不会影响已保存的历史调度快照。

### Dealer（车辆目录、冷机选配与配件商城）

* 顶部提供 **`Vehicles`** 与 **`Parts & Accessories`** 两个子板块。

* 车型参数统一采用**新车 MSRP 口径**并标注来源置信度（`Verified` / `Estimated` / `User Defined`）；支持展开折叠式参数表与 **Acquire to HQ** 购置到总部。

* **内置 9 款车型**：

  * **牵引车（4 款）**：

    * **`2018 Freightliner Cascadia (Day Cab)`** — `6.8 MPG`、`16,800 lbs` curb、`$135,000` MSRP (`Estimated`)

    * **`2016 Freightliner Cascadia Evolution (72" Sleeper)`** — `6.3 MPG`、`19,500 lbs` curb、`200 gal`、`$145,000` MSRP (`Estimated`)

    * **`2017 Kenworth T680 (Day Cab)`** — `6.9 MPG`、`17,100 lbs` curb、`160 gal`、`$142,000` MSRP (`Estimated`)

    * **`2017 Kenworth T680 (76" Sleeper)`** — `6.4 MPG`、`19,800 lbs` curb、`200 gal`、`$155,000` MSRP (`Estimated`)

  * **干厢挂车（2 款）**：

    * **`2020 Utility Trailer 4000D-X Composite (53 ft Dry Van)`** — `12,380 lbs` empty、`65,000 lbs` GVWR、`52,620 lbs` payload、`4,066 cu ft`、`26 plt`、`$42,000` MSRP (`Estimated`)

    * **`2018 Wabash DuraPlate (53 ft Dry Van)`** — `13,600 lbs` empty、`68,000 lbs` GVWR、`54,400 lbs` payload、`4,050 cu ft`、`26 plt`、`$41,000` MSRP (`Estimated`)

  * **食品级罐车（1 款）**：

    * **`2022 Wabash Brenner 6500 gal (3A Sanitary)`** — 食品级不锈钢罐体、`6,500 gal`、`$90,000` MSRP (`Estimated`)

  * **冷链挂车（2 款，购置时可选配 TRU 冷机）**：

    * **`2022 Utility 3000R (53 ft Reefer)`** — `13,700 lbs` bare box、`65,000 lbs` GVWR、`3,720 cu ft`、`26 plt`、`$58,000` bare MSRP (`Estimated`)

    * **`2022 Wabash ArcticLite (53 ft Reefer)`** — `14,000 lbs` bare box、`68,000 lbs` GVWR、`3,720 cu ft`、`26 plt`、`$60,000` bare MSRP (`Estimated`)

* **可选冷机（TRU，`data/reefer_units/`）**：购置冷链挂车时自动折叠并排展示厢体与冷机参数：

  * **`Thermo King Precedent S-600`**（`+1,948 lbs` 含 50 gal 油箱、`0.8 gal/hr`、`+$25,000` `Estimated`）

  * **`Carrier Transicold X4 7500`**（`+1,805 lbs` 含电瓶与 50 gal 油箱、`0.8 gal/hr`、`+$25,000` `Estimated`）

* **配件商城（3 款侧裙，`data/parts/`）**：支持采购 **Wabash DuraPlate AeroSkirt (53 ft)**（`$1,200`）、**Wabash AeroSkirt CX (53 ft)**（`$1,400`）与 **Transtex EDGE Skirt**（`$750`）至车队配件库存。

### Fleet（车队与配件库存）

* 提供 **`Vehicles`** 与 **`Parts Inventory`** 两个子板块。

* 列表按 `TRACTOR`、`TRAILER` 分组并按 `Unit #` 自然排序，显示 `Day Cab` / `Sleeper`、`Dry Van` / `Reefer` / `Tanker`、冷机型号、绿色 **`Skirted`** 徽章与罐车 **`Clean` / `Dirty`** 标签。

* **实时动态状态**（由纯函数推导，不每秒写 `localStorage`）：

  * **在途调度**：驾驶中显示 `Driving (LA → SD) · XX% · PLN-xxxx`；装卸期间仅对应 **Trailer** 显示 `Loading` / `Unloading`，配套 **Tractor** 显示 **`Waiting (TERM) · PLN-xxxx`**。

  * **洗罐 / 外观洗车**：入湾后显示 **`Waiting to Wash`** → 开始清洗后显示 **`Washing · XX%`** → 完成后显示 **`Wash Complete`**（食品罐 CIP 洗罐显示 **`Wash Complete · Clean`**）。

* 支持行内修改 **`Unit #`（Save #）** 与归档设备（`In Transit` / `Maintenance` / `Washing` 状态下受锁保护）。

* **位置锁定规则**：禁用自由瞬移改位置；设备移动只能通过 **Operations** 内的真实调度或手动调车完成。

* **`Equipment Location History (N)`** 默认折叠（原生 `<details>`）。

### Wash（洗车与食品级洗罐中心）

* 提供 **`Tank Washout (Interior)`** 与 **`Truck Wash (Exterior)`** 两个子板块。

* **食品级罐车认证洗罐站**：仅限 **`LA`、`FRS`、`LB`、`OAK`** 4 个认证站点支持内部 CIP 洗罐；罐车完成一次 `Loaded` 货运后自动标为 **`Dirty`**，未洗净前禁止接下一单（停在非认证站会提示用手动调车移回）。

* **定时洗罐流程（V4.2.0–V4.2.3）**：

  * 点击 **`Run CIP Washout (120m · $250)`** 后开始计时，界面隐藏开始按键、禁用 **`Remove`**，并实时展示进度条、百分比、剩余时间与 ETA。

  * 时间到达后自动变为 **`Clean · Ready to Release`** 并写入 `wash_records`（含耗时与费用），**仍保持在 Wash 锁定状态**，需手动点击 **`Remove`** 验收放行后才恢复 `Available`。

* **普通外观洗车（Truck Wash，V4.3.0）**：全 7 个站点可用，与食品级 CIP 洗罐共用同一套定时状态流（`Waiting to Wash` → `Washing · XX%` → `Wash Complete · Ready to Release`，期间隐藏开始按钮并禁用 `Remove`）。默认牵引车 **`30 min` / `$52`**、挂车 **`25 min` / `$35`**；**外观洗车不会清除罐车内部的 `Dirty` 标识**。

### Maintenance（维护检修与侧裙改装）

* 支持将空闲设备移入维护区（锁定不可调度、不可归档、不可进洗车间），当前版本保持即时完成检修并写入维护日志。

* 支持为进入维护区的 **Dry Van / Reefer** 安装或拆卸库存中的 **Side Skirt（侧裙）**，安装后实时扣减挂车可用载重并提升空/重驶 MPG，卸载后部件退回 **`Parts Inventory`**。

### Operations（三板块调度中心）

顶部为 **Lower 48 / 加州 7 城地图** + 固定 3 按钮模式切换：**`Freight Dispatch`** / **`Equipment Repositioning`** / **`Active Dispatches (N)`**。

#### 模式一：Freight Dispatch（货运优化调度）

* **订单创建**：按 `Dry Van` / `Reefer` / `Tanker` 动态切换输入字段：

  * `Dry Van`：重量、容积、托盘、是否允许拼箱（**Allow Consolidation**，取消勾选即为 **Dedicated** 专车）。

  * `Reefer`：额外选择温度模式 **`Chilled (36°F)`** / **`Frozen (0°F)`** / **`Ambient (55–65°F)`**；严禁与 Dry Van 混装，仅允许同温区拼箱，并按行驶时长独立扣除染色柴油冷机油费。

  * `Tanker`：重量、加仑数（`volume_gal`）、子类型（`Food Grade`），默认专车执行。

* **物理与法规约束**：校验容积、托盘、结构载重、联邦 `80,000 lbs` GCWR（含 TRU 与 Side Skirt 净重）、`Day Cab 450 mi` 硬上限与返程/酒店规则；自动标记物理不可行订单（**`Recommended to Reject`**）。

* **多方案对比与经济优先排序**：支持在最多 3 组方案卡（如 Max Profit / Min Lateness 等）间切换；多单启发式结果统一标注 `Feasible` / `Best Found` / `Best Found (With Late Orders)`（仅单订单标注 `Optimal`）。

* **三表联动预览**：**Order Dispatch Schedule**、**Tractor Movement Schedule**（纯行驶段）、**Tractor Terminal Stop & Wait Schedule**（停靠等待拆分）。

* 点击 **`Start Dispatch`** 时自动按当前全局仿真时间重锚定，仅锁定该方案分配的车辆/挂车/订单，空闲资源可继续发起**多轮并发调度**。

#### 模式二：Equipment Repositioning（手动空车/空挂调车）

* 支持添加一条或多条 **`Bobtail`** 或 **`Empty`** 调车任务，自动串联校验牵引车与同站可用挂车位置及 `Day Cab` 规则。

* 点击 **`Calculate Cost & Preview`** 预览逐腿成本（司机工资 + 油费 + 短途接驳/酒店费），确认无误后点击 **`Start Reposition`** 启动进入 `Active Dispatches`。

#### 模式三：Active Dispatches (N)（进行中调度监控）

* 集中展示所有正在执行的 **`Freight`** 与 **`Reposition`** 方案卡片，每张卡顶部显示计划编号、类型徽章、阶段数量汇总（如 `1 Loading · 2 Driving · 1 Done`）、总进度条与最终 ETA。

* **`Freight` 卡片**提供 **`By Tractor | By Order`** 切换键（默认 `By Tractor`）：

  * **`By Tractor`**：逐车展示实时阶段、挂车、所载订单、进度 `%` 与下一节点剩余时间。

  * **`By Order`**：逐单展示 **`Commodity`**、**`Detail`**（按车型自动区分：Tanker 仅显示 `lbs · gal` 不显示托盘数，Dry Van 显示 `lbs · cu ft · plt`，Reefer 附带温控徽章）、路线、实时状态、进度 `%` 与 **ETA vs Deadline**。

* **`Reposition` 卡片**直接以车辆视角展示（不含 `Orders` 列）。

* 任一方案全部航段到达终点后自动幂等结算：移入历史记录、更新车辆终点位置、释放锁，若为罐车 `Loaded` 航段则自动标为 `Dirty`。

* 三个模式底部的 **`Completed Dispatch History (N)`** 均默认折叠（原生 `<details>`）。

### 预留扩展字段（暂未启用，默认 `0` / `null` / `false`）

* `enable_hos`、`earliest_pickup_min`、`service_minutes`、`available_at_min`、`hos_drive_used_min`、`rest_until_min`（用于后续驾驶员工时 HOS 与时间窗扩展）。

## 5. 测试命令

```
npm run test:c    # 编译并运行纯 C11 核心单元测试（当前 15/15 通过，gcc -std=c11 -O2 -Wall -Wextra -Werror 0 警告）
npm test          # 运行 JS 集成测试套件（当前 38/38 通过，覆盖 V1–V4.4 全部核心流程、时间窗、Pre-Trip Check 与取消派单逻辑）
npm run test:db   # 运行 SQLite Migration 001/002 UP/DOWN 与约束测试

```

## 6. 已知限制

1. 未预编译 `wasm/trucking_core.wasm`（当前环境未安装 Emscripten `emsdk`）；前端使用 `js-mirror` 模式。

2. 浏览器内暂未内置 `@sqlite.org/sqlite-wasm` 二进制包；SQLite 表结构与迁移已通过 Python `sqlite3` 验证。

3. 目前尚未接入公司总现金余额账本（洗罐费与调度利润作为不可变记录保存），保养检修（`Maintenance`）暂未接入仿真时钟；地图暂不绘制车辆实时移动动画；暂未启用驾驶员工时（HOS）。