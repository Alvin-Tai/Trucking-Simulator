# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V3.4.1**。

## 1. 项目介绍

Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Operations、Fleet、Maintenance、Wash、Dealer、Settings** 六大核心模块展开，基于加州 7 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`、`LB`、`OAK`，默认总部 `LA`）与已核验的双向公路里程矩阵，支持：

- 多订单拼箱、**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**
- **Trailer 预定复用**、**Empty 空挂调配** 与 **Bobtail 单放牵引车**
- 联邦 **`80,000 lbs` GCWR** 总重限制与 **`Day Cab 450 mi` 硬上限与返程/接驳规则（已移除旧 300 mi 限制）** 里程约束
- **时间感知调度**：托盘装卸耗时、**Pre-load 预装挂车**、**Drop & Hook 进场挂车时间**、固定迟到罚款（`$300/单`）与物理不可行订单**建议拒接**提示
- **双模式运营**：**Freight Dispatch**（货运优化调度）与 **Equipment Repositioning**（手动空车/空挂调车，先预览成本再存档）
- 不可变成本利润快照、设备位置历史记录与 JSON 导入/导出备份

## 2. 技术架构

- **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）
- **核心业务与算法**：纯 **C11**（`core/`）与 JS 引擎（`frontend/js/services/engineService.js`）双端逻辑对齐；预置 Emscripten 编译脚本（`wasm/build.sh`），未编译 `.wasm` 时通过 `frontend/js/adapters/wasmAdapter.js` 无缝切换至 `js-mirror` 模式
- **多线程调度**：`frontend/js/workers/dispatch-worker.js`（带版本号防旧缓存 `?v=3.3.0`，支持进度上报与随时 **Stop Optimization** 保留最佳方案）
- **数据与持久化**：
  - `database/migrations/` 提供 SQLite 版本化 Schema 与 Migration（`001`/`002`，已通过 Python `sqlite3` 验证）
  - 浏览器开箱使用 `localStorage`（**Schema `v12`**，支持从旧存档无损迁移补全默认值、同步最新车型显示名与 Day Cab MPG），并提供一键 JSON 导入/导出备份
- **地图与里程**：Leaflet + OpenStreetMap（在线自动加载瓦片）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染 + 本地预置已核验加州 7 城（21 条双向航线）公路里程矩阵（严禁静默退化为直线距离）

## 3. 启动方式（严禁直接双击 `file://` 打开）

### macOS 终端启动

```bash
bash start.command
```

*若希望双击启动且被 Gatekeeper 拦截，运行一次 `xattr -d com.apple.quarantine start.command && chmod +x start.command` 即可。*

### Node.js 启动

```bash
npm start
```

启动后访问 `http://127.0.0.1:8000/frontend/`（每次更新后建议按 `Cmd + Shift + R` 强制刷新）。

## 4. 核心功能说明

### Settings（公司、经济与调度参数）
- 可编辑公司信息（USDOT / KYU 仅作档案字段）、总部枢纽、默认经济与时间参数：
  - **Diesel Price**：默认 **`$6.50 / gal`**（2026-12 加州零售均值）
  - **Driver Cost Per Mile**：默认 **`$0.65 / mi`**
  - **Default Rate**：默认 **`$0.00010 / lb / mi`**
  - **Average Effective Speed**：默认 **`45 mph`**（基于加州 `55 mph` 法定卡车限速保守折算匝道、坡道与拥堵）
  - **Day Cab No-Hotel Range / Hard Max / Overnight Hotel Fee**：已移除旧 `300 mi` 限制；默认 **`450 mi`（硬上限） / `$150/晚` / `150 mi`（货运返程 Bobtail 阈值） / `100 mi`（手动调车短途接驳阈值，`$2.00/mi` 且封顶 `$150`）**。货运调度停在外地且返程 `<= 150 mi`（含返程 `<= 450 mi`）自动追加付费 `Bobtail` 回家，超过则比较 `$150` 酒店与返程 Bobtail 择低；手动调车停在外地 `<= 100 mi` 收接驳费（封顶 `$150`），`> 100 mi` 收 `$150` 酒店费；闭环与 `Sleeper` 始终 `$0`
  - **Late Penalty**：默认 **`$300 / Late Order`**（扣除至净利润并单独展示，`0` 可关闭）
  - **Fixed Dock Time**：默认 **`15 min / stop`**（门卫登记、靠台、开关门与 BOL，同站多单只收 1 次）
  - **Pallet Service Rate**：默认 **`2 min / pallet`**（叉车装卸效率，`0` 可关闭）
  - **Drop & Hook Time**：默认 **`15 min`**（车头晚到且挂车已预装完成时的进场挂车耗时，`0` 可关闭）
- 修改默认参数不会影响已保存的历史调度快照。

### Dealer（车型目录与购置）
- 车型参数按类别存放在 `data/vehicles/`（`index.json` + `tractors/` + `trailers/`），统一采用**新车 MSRP 口径**并标注来源置信度（`Verified` / `Estimated` / `User Defined`）。
- 类别标签统一大写展示（`TRACTOR` / `TRAILER`）；默认收起详细参数，点击 **View Specifications** 可展开表格视图；支持 **Acquire to HQ** 购置到总部。
- 当前内置 6 款车型：
  - **`2018 Freightliner Cascadia (Day Cab)`** — `6.8 MPG` (`Estimated`)、`16,800 lbs` curb、`80,000 lbs` GCWR、`$135,000` MSRP (`Estimated`)
  - **`2016 Freightliner Cascadia Evolution (72" Sleeper)`** — `6.3 MPG` (`Estimated`)、`19,500 lbs` curb、`200 gal`、`80,000 lbs` GCWR、`$145,000` MSRP (`Estimated`)
  - **`2020 Utility Trailer 4000D-X Composite (53 ft Dry Van)`** — `12,380 lbs` empty、`65,000 lbs` GVWR、`52,620 lbs` payload、`4,066 cu ft`、`26 plt`、`$42,000` MSRP (`Estimated`)
  - **`2017 Kenworth T680 (Day Cab)`** — `6.9 MPG` (`Estimated`)、`17,100 lbs` curb、`160 gal`、`80,000 lbs` GCWR、`$142,000` MSRP (`Estimated`)
  - **`2017 Kenworth T680 (76" Sleeper)`** — `6.4 MPG` (`Estimated`)、`19,800 lbs` curb、`200 gal`、`80,000 lbs` GCWR、`$155,000` MSRP (`Estimated`)
  - **`2018 Wabash DuraPlate (53 ft Dry Van)`** — `13,600 lbs` empty、`68,000 lbs` GVWR、`54,400 lbs` payload、`4,050 cu ft`、`26 plt`、`$41,000` MSRP (`Estimated`)

### Fleet（车队管理）
- 列表自动将 `TRACTOR` 与 `TRAILER` 分组排列（组内按 `Unit #` 自然排序），牵引车显示 `Day Cab` / `Sleeper` 副标签，挂车显示 `trailer_type` 副标签。
- 支持随时在列表内修改 `Unit #`（**Save #**）与归档设备（保护历史记录）。
- **位置锁定规则**：自 V2.3.0 起已禁用在 Fleet 中自由瞬移修改车辆位置；所有车辆移动必须通过 **Operations** 内的货运调度或手动调车模式完成，以保证时间、油耗与历史记录真实闭环。

### Operations（双模式调度中心）

#### 模式一：Freight Dispatch（货运优化调度）
- **订单管理**：创建订单需填写重量、容积、托盘数与 **Delivery Deadline（`due_in_hours`，默认 `24h`）**；支持 **Delete** 移除 Open 订单（已完成订单受保护）。
- **容量与里程约束**：校验挂车容积、托盘、结构载重、联邦 `80,000 lbs` GCWR 限重（`车头自重 + 挂车空重 + 当前货重 ≤ min(80,000, tractor.gcwr_lbs)`）以及 **`Day Cab 450 mi` 硬上限与返程/接驳规则（已移除旧 300 mi 限制）** 排班总里程限制。
  - 以 `Utility 4000D-X` 为例：搭配 Day Cab 合法载重上限为 **`50,820 lbs`**，搭配 Sleeper 为 **`48,120 lbs`**。
  - 以 `Wabash DuraPlate` 为例：搭配 Day Cab 合法载重上限为 **`49,600 lbs`**，搭配 Sleeper 为 **`46,900 lbs`**。
- **时间、装卸与预装规则**：
  - 内部统一使用**整数分钟**，全局从 `t = 0` 开始。
  - 停靠装卸耗时：`base_dock_minutes + 托盘数 × minutes_per_pallet`（同站多单只收 1 次固定时间；`Empty` / `Bobtail` 记 `0m`）。
  - **Pre-load 预装与 Drop & Hook**：当起点站已有空挂且早于车头可用时，挂车从 `t = 0`（或可用时刻）立即开始装货；若车头到站时已装完，只需耗时 `drop_hook_minutes`（默认 `15m`）即可离场。
  - **完成判定与罚款**：每单以**卸货完成时刻**（`arrive_min + unload_min`）判定是否准点；超时订单按 `late_penalty_usd_per_order`（默认 `$300/单`）从净利润中扣除并单独展示 `Late Penalty: -$XXX`。
- **排序优先级与兜底策略**：严格按「最小化超时单数 → 最小化总超时分钟数 → 最大化净利润 → 最少 Day Cab 返程 Bobtail 里程」4 级优先级排序；若无法全部准时，返回 **`Best Found (With Late Orders)`** 并标红提示；多单启发式结果统一标注为 `Feasible` / `Best Found`（仅单订单标注 `Optimal`）。
- **建议拒接提示区**：当订单截止时间小于纯物理下界（`装货 + 直达行驶 + 卸货`）时，在 **`Recommended to Reject (Physically Infeasible)`** 区域列出缺口时长，由用户手动决定是否删单。
- **三表联动展示**：
  1. **Order Dispatch Schedule（订单视角）**：每单逐段路线、`Tractor`、`Trailer`、`Depart → Arrive`、`Deadline`、`Slack` 与状态。
  2. **Tractor Movement Schedule（牵引车视角 · 纯行驶段）**：只记录正式离场（`start_min`）至刚到站（`arrive_min`，未开始等待前）的纯驾驶时长与单段利润。
  3. **Tractor Terminal Stop & Wait Schedule（站场停靠与等待附表）**：逐车按起点、中间站、终点列出每站停靠起止时刻、总等待时间及原因拆分（`Load` / `Pre-load · Drop & Hook` / `Wait` / `Unload`）。

#### 模式二：Equipment Repositioning（手动空车/空挂调车）
- 不拉货，支持手动添加一条或多条 **`Bobtail`**（单放牵引车）或 **`Empty`**（牵引车拉空挂）调车任务。
- 严格校验挂车必须有牵引车、起点位置顺序串联（上一腿终点作为下一腿可用起点），并遵守 **`Day Cab 450 mi` 硬上限与返程/接驳规则（已移除旧 300 mi 限制）** 限制。
- 点击 **`Calculate Cost & Preview`** 可在表格最后一列 **`Est. Cost`** 查看每一趟的真实成本（司机工资 + 油费）及汇总；任意修改/增删都会清空预览并禁用保存，重算确认满意后再点击 **`Complete & Save Dispatch`** 移动设备并写入历史快照。

### 预留扩展字段（暂未启用，默认 `0` / `null` / `false`）
- `enable_hos`、`earliest_pickup_min`、`service_minutes`、`available_at_min`、`hos_drive_used_min`、`rest_until_min`（用于后续驾驶员工时 HOS 与时间窗扩展）。

## 5. 测试命令

```bash
npm run test:c    # 编译并运行纯 C11 核心单元测试（当前 14/14 通过，-Wall -Wextra -Werror 0 警告）
npm test          # 运行 JS 业务逻辑、拼车、PDP、GCWR、装卸预装、罚款、拒接与手动调车测试（当前 28/28 通过）
npm run test:db   # 运行 SQLite Migration 001/002 UP/DOWN 与约束测试
```

## 6. 已知限制

1. 未预编译 `wasm/trucking_core.wasm`（当前环境未安装 Emscripten `emsdk`）；前端使用 `js-mirror` 模式。
2. 浏览器内暂未内置 `@sqlite.org/sqlite-wasm` 二进制包；SQLite 表结构与迁移已通过 Python `sqlite3` 验证。
3. 确认保存调度方案后，车辆立即移至终点位置，暂不模拟实时行驶动画或驾驶员工时（HOS）。
