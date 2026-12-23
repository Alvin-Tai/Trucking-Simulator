# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V2.2.0**。

## 1. 项目介绍

Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Settings、Dealer、Fleet、Operations** 四大核心模块展开，采用加州 5 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`，默认总部 `LA`）与已核验的双向公路里程矩阵，支持多订单拼箱、**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**、**Trailer 预定复用与自动拖空挂**、**联邦 80,000 lbs 总重限制（GCWR）**、**时间感知调度与订单时限约束**、双视角调度方案表、Web Worker 异步优化、设备独立位置与历史记录管理、不可变成本利润快照，以及用户数据导入/导出备份。

## 2. 技术架构

* **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）

* **核心业务与算法**：纯 **C11**（`core/`）与 JS 引擎（`frontend/js/services/engineService.js`）双端逻辑对齐；预置 Emscripten 编译脚本（`wasm/build.sh`），未编译 `.wasm` 时通过 `frontend/js/adapters/wasmAdapter.js` 无缝切换至 JS 引擎（状态栏如实显示 `js-mirror`）

* **多线程调度**：`frontend/js/workers/dispatch-worker.js`（支持进度上报与随时点击 **Stop Optimization** 保留当前最佳方案）

* **数据库与持久化**：

  * `database/migrations/` 提供 SQLite 版本化 Schema 与 Migration（`001`/`002`，已通过 Python `sqlite3` 验证）

  * 浏览器开箱使用 `localStorage`（Schema `v3`，支持从旧存档无损迁移补全默认值），并提供一键 JSON 导入/导出备份

* **地图与里程**：Leaflet + OpenStreetMap（在线自动加载瓦片）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染 + 本地预置已核验加州 5 城公路里程矩阵（严禁静默退化为直线距离）

## 3. 启动方式（严禁直接双击 `file://` 打开）

### macOS 终端启动

```
bash start.command

```

*(若希望双击启动且被 Gatekeeper 拦截，运行一次 `xattr -d com.apple.quarantine start.command && chmod +x start.command` 即可。)*

### Node.js 启动

```
npm start

```

启动后访问 `http://127.0.0.1:8000/frontend/`（更新后可按 `Cmd + Shift + R` 强制刷新）。

## 4. 核心功能说明

* **Settings（公司与经济/时间参数）**

  * 可编辑公司信息（USDOT / KYU 仅作档案字段）、总部枢纽、柴油价格（默认 `$6.50/gal`（2026-12 加州零售均值））、司机成本（默认 `$0.65/mi`）、默认运价（默认 `$0.00010/lb/mi`）与 **Average Effective Speed**（默认 `45 mph`，基于加州 `55 mph` 法定卡车限速保守折算匝道、坡道与拥堵）。

  * 修改默认参数不会影响已保存的历史调度快照。

* **Dealer（车型目录与购置）**

  * 车型参数按类别存放在 `data/vehicles/`（`index.json` + `tractors/` + `trailers/`），统一采用**新车 MSRP 口径**并标注来源置信度（`Verified` / `Estimated` / `User Defined`）。

  * 默认收起详细参数，点击 **View Specifications** 可展开表格视图；支持 **Acquire to HQ** 购置到总部。

  
* **V2.2.0 装卸时间、预装、罚款与拒接提示**：默认迟到罚款 `$300 / 单`（可配置，计入净利润并单独展示），装卸耗时采用 `15m 固定 + 2m/托盘`（同站只收一次固定时间，卸完货才算完成）；起点有挂无车时支持从 `t = 0` 预装并在车头晚到时仅计 `15m` 进场挂车（`drop_hook_minutes`）；调度结果新增物理不可行订单（装货 + 直达 + 卸货 > 截止时间）的**建议拒接**提示区，并以车为主体的表格新增 `Dest Wait / Dock` 列。
  * 当前内置车型：`2018 Freightliner Cascadia (Day Cab)`、`2016 Freightliner Cascadia Evolution (72" Sleeper)`、`2020 Utility Trailer 4000D-X Composite (53 ft Dry Van)`、`2018 Wabash DuraPlate (53 ft Dry Van)`。

* **Fleet（车队管理）**

  * 列表自动将 `tractor` 与 `trailer` 分组排列（组内按 `Unit #` 自然排序），牵引车显示 `Day Cab` / `Sleeper` 副标签，挂车显示 `trailer_type` 副标签。

  * 支持随时在列表内修改 `Unit #`（**Save #**）、手动调整车辆位置（记录位置历史）与归档。

* **Operations（订单与时间感知调度）**

  * **订单管理**：创建订单时需填写重量、容积、托盘数与 **Delivery Deadline（`due_in_hours`，必填，默认 `24h`）**；支持 **Delete** 移除 Open 订单（已完成订单受保护）。

  * **容量与联邦总重约束**：双端同步校验挂车容积、托盘、结构载重、联邦 `80,000 lbs` GCWR 限重，以及 **`Day Cab ≤ 300 mi` 总排班里程限制**（可在 Settings 调整，超长排班需使用 `Sleeper`）（`车头自重 + 挂车空重 + 当前货重 ≤ min(80,000, tractor.gcwr_lbs)`）。以 `16,800 lb` Cascadia 为例，Utility 4000D-X 合法载重上限为 `50,820 lbs`，Wabash DuraPlate 为 `49,600 lbs`。

  * **多种调度策略自动比较**：同时评估 **Point-to-Point**、**Multi-Stop LTL**（同起点多站卸货）、**PDP 中途顺路装货 / 先卸后装**、**Trailer 预定复用**、**Empty 空挂调配**、**Bobtail 单放牵引车** 以及 **联合选型 `(tractor, trailer)`**。

  * **时间规则与兜底策略**：内部统一使用**整数分钟**，第一辆车出发（`t = 0`）时所有 Open 订单同时开始倒计时。方案严格按「最小化总超时分钟数 → 最小化超时单数 → 最大化净利润」排序；若无法全部准时，返回 **`Best Found (With Late Orders)`**（C11 为 `TS_SOLVER_BEST_FOUND_LATE`）并标红提示超时订单与超出时长。多单启发式结果统一标注为 `Feasible` / `Best Found`（仅单订单标注 `Optimal`）。

  * **双表格调度展示**：

    * **Order Dispatch Schedule（订单视角）**：每单逐段路线、`Tractor`、`Trailer`、`Depart → Arrive`、`Deadline`、`Slack`、状态（`On Time` / `Late`）。

    * **Tractor Movement Schedule（牵引车视角）**：每辆牵引车按时间顺序的 `Bobtail` / `Empty` / `Loaded` 行程、所拉挂车、所载订单、里程、耗时、`Depart → Arrive` 与单段利润。

    * 确认保存后车辆立即更新至终点枢纽，同时写入不可变成本快照与位置历史。

  * **预留扩展字段（暂未启用，默认 `0` / `null` / `false`）**：`default_service_minutes`、`drop_hook_minutes`、`enable_hos`、`earliest_pickup_min`、`service_minutes`、`available_at_min`、`hos_drive_used_min`、`rest_until_min`。

## 5. 测试命令

```
npm run test:c    # 编译并运行纯 C11 核心单元测试（当前 11/11 通过，-Wall -Wextra -Werror 0 警告）
npm test          # 运行 JS 业务逻辑、拼车、PDP、GCWR 与时间调度集成测试（当前 19/19 通过）
npm run test:db   # 运行 SQLite Migration 001/002 UP/DOWN 与约束测试

```

## 6. 已知限制

1. 未预编译 `wasm/trucking_core.wasm`（当前环境未安装 Emscripten `emsdk`）；前端使用 `js-mirror` 模式，C11 核心（`core/`）已同步至 V2.0.0。

2. 浏览器内暂未内置 `@sqlite.org/sqlite-wasm` 二进制包；SQLite 表结构与迁移已通过 Python `sqlite3` 验证。

3. 确认保存调度方案后，车辆立即移至终点位置，暂不模拟实时行驶动画、装卸耗时或驾驶员工时（HOS）。