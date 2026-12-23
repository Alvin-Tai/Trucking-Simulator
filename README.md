# Trucking Simulator

**US Trucking Company Management & Dispatch Simulator** — 当前版本：**V1.3.0**。

## 1. 项目介绍
Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。围绕 **Settings、Dealer、Fleet、Operations** 四大核心模块展开，采用加州 5 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`）与已核验的双向公路里程矩阵，支持多订单拼箱、**Multi-Stop 顺路卸货**、**PDP 中途顺路装货 / 先卸后装**、**Trailer 预定复用（Reserved）与自动拖空挂（Empty）**、Web Worker 异步优化、设备独立位置与历史记录管理、不可变成本利润快照，以及用户数据导入/导出备份。

## 2. 技术架构
- **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）
- **核心业务与算法**：纯 **C11**（`core/`）+ 预置 Emscripten 编译脚本（`wasm/build.sh`）；在未编译 `.wasm` 时通过 `frontend/js/adapters/wasmAdapter.js` 无缝切换至 JS 引擎（状态栏如实显示 `js-mirror`）
- **多线程调度**：`frontend/js/workers/dispatch-worker.js`（支持进度上报与随时点击 **Stop Optimization** 保留当前最佳可行解）
- **数据库与持久化**：
  - `database/migrations/` 提供完整 SQLite 版本化 Schema 与 Migration（已通过 Python `sqlite3` 实测验证）
  - V1.x 开箱运行使用浏览器 `localStorage`（程序代码与用户数据分离）+ 一键 JSON 备份导入/导出
- **地图与里程**：Leaflet + OpenStreetMap（在线自动加载瓦片）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染 + 本地预置已核验加州 5 城公路里程矩阵（严禁静默退化为直线距离）

## 3. 启动方式（严禁直接双击 `file://` 打开）
### macOS 终端启动
```bash
bash start.command
```
*(若希望双击启动且被 Gatekeeper 拦截，运行一次 `xattr -d com.apple.quarantine start.command && chmod +x start.command` 即可。)*

### Node.js 启动
```bash
npm start
```
访问 `http://127.0.0.1:8000/frontend/`。

## 4. 核心功能说明（V1.3.0）
- **Dealer（V1.1.2）**：默认收起详细参数，仅显示年份品牌型号、类别/置信度标签与 **Acquire to HQ** 按钮；点击 **View Specifications** 可展开原表格参数视图。新增 **2018 Wabash DuraPlate (53 ft Dry Van)**。
- **Fleet（V1.3.0）**：表格自动将 **`tractor`** 与 **`trailer`** 分组排在一起（组内按 `Unit #` 自然排序），显示 `cab_type` / `trailer_type` 副标签（原色不变）；每辆设备的 **Unit #** 可随时在列表内编辑并点击 **Save #** 修改；支持位置手动调整与历史记录、归档。
- **车型数据管理（V1.3.0）**：车型参数已按类别拆入 `data/vehicles/`（`index.json` + `tractors/` + `trailers/`），统一采用**新车 MSRP 估算价**口径。
- **Operations**：
  - 支持 **Delete** 移除超运力或录入错误的待调度订单（已完成订单仍受保护）。
  - **美国联邦 80,000 lbs 总重限制（GCWR，V1.2.0）**：在 JS 引擎与 C11 核心（`core/`）双端同步执行 `车头自重 + 挂车空重 + 当前货重 ≤ min(80,000, tractor.gcwr_lbs)`；以 16,800 lb Cascadia 为例，Utility 4000D-X 合法载重上限为 `50,820 lbs`，Wabash DuraPlate 为 `49,600 lbs`。
- **C11 核心完全同步（V1.2.0）**：`core/` 已与 JS 引擎对齐，包含显式 `Bobtail/Empty/Loaded` 分段、Multi-Stop LTL、挂车预留复用、空挂调度、PDP 中途装卸、联合选型及 80,000 lbs 总重校验。
- **车头 + 挂车联合选型（V1.1.1）**：PDP 开新路线时联合评估 `(Bobtail: 车头 → 挂车) + (Empty: 挂车 → 始发地) + (Loaded: 始发地 → 终点)` 总里程，并优先分配空闲车头，避免只看挂车位置导致额外空跑。
- **Multi-Stop 顺路拼车**：同起点、不同终点的订单可在容量允许时合并装入同一台挂车，比较“分车直跑”与“顺路多站卸货”。
  - **PDP 中途顺路装货 / 先卸后装**：半满挂车可在途中枢纽加装顺路新货，也可在某站先卸货腾出空间后再装新货；逐段动态校验重量、容积和托盘上限。
  - **Trailer 预定复用（Reserved）与自动拖空挂（Empty）**：自动比较“预定前序到达的挂车”和“从其他枢纽拖空挂过来”，选取利润最高的可行方案。
  - **逐段行程记录**：任何车辆从 X 地移到 Y 地均单独记为一行（**`Bobtail`** / **`Empty`** / **`Loaded`**，并标出 `Pick:` 与 `Drop:` 订单）。

## 5. 测试命令
```bash
npm run test:c    # 编译并运行纯 C11 核心单元测试
npm test          # 运行 JS 业务逻辑、Multi-Stop、PDP、空挂、预定与备份集成测试
npm run test:db   # 运行 SQLite Migration UP/DOWN 与约束测试
```

## 6. 已知限制
1. 未预编译 `wasm/trucking_core.wasm`（当前环境未安装 Emscripten `emsdk`）；前端使用 `js-mirror` 模式。
2. 浏览器内暂未内置 `@sqlite.org/sqlite-wasm` 二进制包；SQLite 表结构与迁移已通过 Python `sqlite3` 验证。
3. V1.1.0 的 Multi-Stop / PDP / 预定复用 / 自动拖空挂更新在 JS 调度引擎中实现；`core/src/` 的 C11 同步将在后续编译 WASM 阶段统一对齐。

## V2.0.0 Time-Aware Scheduling
- **Global Clock (`t = 0`)**: All Open orders count down simultaneously from when the first vehicle departs.
- **California Effective Speed**: Default `45 mph` (editable in Settings; reflects CA 55 mph truck limit adjusted conservatively for grades, ramps, and traffic).
- **Order Deadlines & Late Fallback**: Required `due_in_hours` (default `24h`). Optimizer minimizes total late minutes first, then maximizes estimated profit (`Best Found (With Late Orders)` with red highlights if any deadline cannot be met).
- **Dual Schedule Tables**: **Order Dispatch Schedule (Order-Centric)** and **Tractor Movement Schedule (Tractor-Centric)**; Confirm & Save still moves vehicles directly to their final terminals.
- **Reserved Future Interfaces**: `default_service_minutes`, `drop_hook_minutes`, `enable_hos`, `earliest_pickup_min`, `service_minutes`, `available_at_min`, `hos_drive_used_min`, `rest_until_min`.
