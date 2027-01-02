# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V7.4.5**（界面徽章显示大版本 **`V7`**，存档 **Schema `v22`**）。

## 1. 项目介绍

Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Operations、Fleet、Maintenance、Wash、Dealer、Drivers、Weather、Calendar、Settings** 九大核心板块与顶栏全局仿真时钟展开，基于加州 8 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`、`LB`、`OAK`、`STK`，默认总部 `LA`）与加州有向高速路网（**496** 节点 / **1,076** 条约 `10 mi` 有向路段），支持：

* **全局仿真时钟（纯锚点公式）**：默认 **`1x` 实时运行**，固定 365 天无年份日历（`Mon, Jan 1 · HH:MM`，2 月固定 28 天），支持切后台与关闭浏览器后的离线追赶、**Play / Pause**（SVG 图标 + 呼吸指示灯）、倍速切换（`1x / 10x / 60x`），以及统一 **`Skip ▾`** 菜单（`+1h / +4h / +1d / +1w / +1mo / Next Event`，`+1mo` 按下个月同日月末截断）

* **司机招募、工号与强制 FMCSA 工时系统（V7.0）**：
  * **独立 `Drivers` 招募板块**（位于 `Dealer` 旁）：每 **30 分钟** 自动刷新，候选人数量在 **`5–8` 人** 之间波动；内置独立姓名词库（`frontend/js/data/driverNames.js`，`19,200+` 种加州多元化姓名组合，去重防撞名）并按真实美国卡车行业比例加权生成性别（**`88% Male / 12% Female`**）；招募阶段**不生成、不显示工号**。
  * **双类司机规则**：**`Local`**（以 `Home Terminal` 为中心、仅驾驶 `Day Cab`、允许同站多司机轮换 `Slip-Seat`、符合 `150 Air-Mile` 短途豁免可免 30m 强制休息）；**`OTR`**（`1:1` 固定绑定 `Sleeper` 牵引车，仅在空闲时允许解绑/改派）。无可用司机或不在同场站的车辆**严禁发车/调车**。
  * **自定义工号与独立薪资结算**：雇佣后自动分配默认工号（**`DRV-01`** 起），可在 **`Fleet → Drivers`** 行内修改并校验唯一性；**调度板块**（货运与调车方案 **`By Driver`** 表、`Active Dispatches` 的 **`Driver`** 列）统一只显示工号。每趟行程严格按实际驾驶司机的个人 **`driver_cpm × miles`** 结算 `driver_cost_usd` 并同步更新总成本与预计利润。
  * **强制 HOS 法规（不可在 `Settings` 关闭）**：严格绑定到**司机本人**（`11h` 驾驶 / `14h` 当班窗口 / `8h-30m` 休息 / `10h` 离线复位 / `70h-8d` 滚动周期与 `34h Restart`），休息期满后由全局时钟**自动复位** HOS 时钟并恢复 `Available`；休息地点（具体高速休息站或 `Terminal`）仅在 `Active Dispatches` 卡片显示。

* **四大挂车类型严格隔离运营**：**Dry Van（干厢）**、**Reefer（冷链，3 档温控独立计费）**、**Food-Grade Tanker（食品级罐车，强制 CIP 洗罐闭环）**、**Grain Hopper（散粮斗车，强制 `Dedicated` 专车运输、无托盘散装 `cu ft` 计量）**

* **真实动态订单池（Load Board）与折叠手动建单**：内置独立货物库 **`data/commodities.json`**（**128 种**加州真实产业货物，含 15 种支持 `LTL / FTL` 双级切换货物、应季果蔬与节日限定货源），`Operations → Freight Dispatch` 顶部动态维护 **`17–21` 单**实时货源（每 **`15 min`** 保留存活旧单并增量补充，`20–90 min` 随机失效模拟同行抢单，支持多维筛选、`Holiday Only` / `Holiday Surge` / `Peak Season` / `Seasonal` / `LTL` / `Dedicated` 徽章与一键 **`Accept Load`** 接单）；未派单前点 **`Return`** 可退回订单池，手动建单点 **`Delete`** 则彻底删除；手动 **`Create Freight Order`** 默认折叠收在订单池下方

* **真实 TMS 4 分组运单与时间窗**：按 **`1. Load & Equipment → 2. Route → 3. Cargo & Requirements → 4. Schedule / Time Window`** 分组（含默认 **`$1,000`** 的 **`Cargo Value ($)`**；`Load ID` 在 **`Open Freight Orders`** 中行内编辑保存），使用动态星期（`Today` \~ `+7d`）+ 整点（`00:00`–`23:00`）填报 **`Earliest Pickup`** 与 **`Delivery Due`**

* **FMCSA 出车 / 收车双检闭环**：每次 `Freight` / `Reposition` 派单出发前执行 **`Pre-Trip Check`（默认 `15 min`）**、收车后执行 **`Post-Trip Check / DVIR`（默认 `15 min`，不计入订单迟到）**；发车前（`Pre-Trip` 或 `Waiting for Pickup` 阶段）支持整单 **`Cancel Dispatch`** 安全回滚（同时释放车辆、挂车、订单与司机）

* **多订单拼箱与高阶路由**：**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**、**Dedicated 专车开关**、**Trailer 预定复用**、**Empty 空挂调配** 与 **Bobtail 单放牵引车**

* **真实重量与里程法规约束**：联邦 **`80,000 lbs` GCWR** 总重限制、侧裙（**Side Skirt**）减重与省油空气动力学加成、**`Day Cab 450 mi` 硬上限**与返程/短途接驳/酒店费规则

* **定时洗罐、外观洗车、保养与冷机工时**：食品级 CIP 洗罐（默认 **`120 min` / `$250`**，限 `LA/FRS/LB/OAK/STK` 5 站）与外观 Truck Wash（牵引车 **`30 min` / `$52`**、挂车 **`25 min` / `$35`**）均接入全局时钟；派单结算自动累计 `odometer_miles` 与冷柜 **`TRU`** 引擎小时数，按 Class 8 现实标准追踪 PM 与 `TRU Service`，空闲时支持 **Side Skirt** 侧裙安装/拆卸

* **解耦两层高精高速路网 + 实时交通与施工**：
  * **逻辑路网层**（`data/roads/states/ca.json`）：**496** 节点 / **1,076** 条有向边（加州卡车 `55 mph` 限速基准）+ **20 个真实休息站/卡车站**，驱动 Dijkstra 动态寻路、实时 ETA 与绕行。
  * **纯官方视觉渲染层**（`data/roads/states/ca_render.json`）：USDOT BTS NTAD National Highway System (NHS) 官方矢量折线（**13,016** 段），支持 **`preferCanvas: true`**、全缩放双向双线渲染、顶层 `hqTopPane` 标记与立交桥端点越界校验。
  * **实时路况与施工**：每 **10 分钟** 演进的 **Caltrans D7 / PeMS** 校准路况（连续峰谷曲线 `getPeakCurveFactor()`、向量潮汐偏置、2-hop 上游回溢）、施工占道（`3–8` 处）与单向封路（`0–2` 处）

* **四季、节日日历与动态运价**：顶栏实时显示季节徽章与市场提示，月度运价倍率 `0.90x–1.18x`（单笔叠加 `±10%` 波动，保底 `0.90x`）；内置 **20 个**年度循环节日/事件（**Calendar** 视图支持 `2 年` 预览、应季果蔬与 **NTDAW** 顶栏横幅）

* **16 大微气候区天气系统与专用地图（V6.4）**：将加州细分为 **16 个**多边形微气候区（射线法点在多边形内判定 + 天气锋面/高压脊/圣安娜焚风 `getSynopticFrontFactor()`），校准至加州 `55 mph` 卡车限速基准；**Weather** 专用地图支持点击查看单张 **Forecast Card**，并联动 `I-5` / `CA-58` / `I-15` 等走廊封路与 ETA

* **天气联动 NPC 交通事故与自动封路处理**：按 **FHWA / NHTSA** 暴露量校准事故率，**玩家车辆 100% 免疫事故**；分级覆盖 **`Minor` / `Major` / `Severe`**（红色警示三角图标）；在途遇到封路每 15 分钟自动评估并切换 **`Trapped`** / **`Detouring`** / **`Holding`**

* **不可变成本利润快照**：历史调度记录、设备位置历史（默认折叠）、洗罐/洗车/保养日志与 JSON 一键导入/导出备份

## 2. 技术架构

* **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）；UI 主版本徽章显示大版本 **`V7`**；主入口 `js/app.js?v=7.4.1`

* **核心业务与服务**：
  * **JS 主引擎**（`frontend/js/services/engineService.js`）：大规模订单启发式搜索（DFS / 模拟退火 SA / 最多 5 组去重方案卡）、时间窗、`Pre-Trip / Post-Trip` 检查与实时路网 ETA。
  * **司机与 HOS 模块**：`frontend/js/data/driverNames.js`（多元化姓名词库与 `88/12` 性别加权）、`frontend/js/services/driverService.js`（招募池波动、工号管理、休息自动复位、`By Driver` 汇总）、`frontend/js/services/hosService.js`（FMCSA `11h/14h/8h-30m/10h/70h-8d/34h` 与 `150 Air-Mile`）。
  * **C11 核心库**（`core/`）：已同步至 **`V6.2.4`** 核心规则；预置 Emscripten 编译脚本（`wasm/build.sh`），未编译 `.wasm` 时由 `wasmAdapter.js` 无缝运行于 `js-mirror` 模式。

* **多线程调度**：`frontend/js/workers/dispatch-worker.js?v=7.4.1`（支持实时进度上报与随时 **Stop Optimization**）

* **数据与持久化**：
  * `database/migrations/` 提供 SQLite 版本化 Schema 与 Migration（`001` / `002`）
  * 浏览器使用 `localStorage`（**Schema `v22`**，支持从旧存档无损迁移），并提供一键 JSON 导入/导出备份
  * 车辆、配件、TRU、货物与路网独立存放于 `data/vehicles/`、`data/parts/`、`data/reefer_units/`、`data/commodities.json`、`data/roads/`

## 3. 启动方式（严禁直接双击 `file://` 打开）

### macOS 终端启动

```bash
bash start.command                  # 推荐：首次启动自动拉取 US Census 州界与 USDOT NHS 官方渲染层；完成后 0 秒跳过
bash start.command --refresh-roads  # 强制重新拉取最新州界与 USDOT NHS 高速渲染层
bash start.command --offline        # 跳过联网检查，完全离线启动
```

### Node.js 启动

```bash
npm start
```

启动后访问 `http://127.0.0.1:8000/frontend/`（每次更新后建议按 **`Cmd + Shift + R`** 强制刷新）。

## 4. 九大板块说明

* **Operations**：实时交通/天气/事故/施工地图 + **Freight Dispatch**（Load Board、折叠手动建单、5 组方案卡、`Order` / `Tractor` / **`By Driver`** / `Terminal Stop` 联动表）+ **Equipment Repositioning**（含 **`By Driver`** 表）+ **Active Dispatches**（`By Tractor | By Order` 切换、实时 **`Driver` 工号列**、在途路段天气与休息站地点）。
* **Fleet**：**`Vehicles`**（行内编辑 `Unit #`、里程/TRU/清洁/PM 状态、归档）、**`Parts Inventory`**（侧裙库存）、**`Drivers`**（行内自定义工号 **`DRV-01`**、姓名/性别/类型/Home/位置、OTR `1:1` 绑定/解绑、实时 HOS 时钟与解雇）。
* **Maintenance**：牵引车 PM、挂车 PM、冷机 `TRU Service` 与侧裙安装/拆卸。
* **Wash**：食品级 CIP 洗罐（5 个认证站）与外观 Truck Wash（全 8 站）。
* **Dealer**：**`Vehicles`** 新车目录（MSRP 参考价与来源标记，冷柜选配 TRU）与 **`Parts & Accessories`**。
* **Drivers**：独立司机招募市场（每 30 分钟刷新 `5–8` 位候选人，展示姓名、性别、类型、Home Terminal、驾龄与个人 CPM，无工号）。
* **Weather**：加州 16 大微气候区专用预报地图（点击任意区域显示单张 **Forecast Card**）。
* **Calendar**：无限循环 365 天月视图日历（20 个节日/事件与应季果蔬）。
* **Settings**：经济、油价、费率、装卸、检车、洗车保养参数（**HOS 强制启用不可关闭**；已移除全局司机 CPM 输入，统一按各司机个人 CPM 结算）。

## 5. 测试命令

```bash
npm test          # 运行 JS 集成测试套件（57/57 PASS）
npm run test:c    # 编译并运行纯 C11 核心单元测试（17/17 PASS）
npm run test:db   # 运行 SQLite Migration 001/002 UP/DOWN 与约束测试
```

## 6. 已知限制

1. **C 引擎同步范围**：`core/`（C11）当前同步至 **`V6.2.4`** 核心算法；V6.3–V7.0 特性（16 微气候区、连续交通峰谷与 2-hop 回溢、司机池与强制 HOS）目前在 JS 层运行；前端使用 `js-mirror` 模式。
2. **浏览器内 SQLite**：暂未内置 `@sqlite.org/sqlite-wasm`；SQLite 结构与迁移已通过 Python `sqlite3` 验证。
3. **尚未接入系统**：公司总现金余额账本、地图实时卡车动画、车辆故障抛锚、Sleeper Berth 卧铺拆分休息（7/3、8/2），以及邻州路网扩展（`BORDER_*` 接口已预留）。
