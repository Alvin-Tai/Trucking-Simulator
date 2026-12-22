# Trucking Simulator V1.0

**US Trucking Company Management & Dispatch Simulator** — 独立 V1.0 完整可运行版本（当前补丁：**V1.0.2**）。

## 1. 项目介绍
Trucking Simulator 是一款基于美国真实卡车运输行业的公司管理与物流调度模拟软件。第一版围绕 **Settings、Dealer、Fleet、Operations** 四大核心模块展开，采用加州 5 个枢纽（`LA`、`SF`、`SD`、`SAC`、`FRS`）与已核验的双向公路里程矩阵，支持多订单拼箱（Trailer Allocation）、Web Worker 异步启发式调度优化、设备独立位置与历史记录管理、不可变成本利润快照，以及用户数据导入/导出备份。

## 2. 技术架构
- **前端界面**：原生 HTML + CSS + JavaScript（ES Modules，无重型框架）
- **核心业务与算法**：纯 **C11**（`core/`）+ 预置 Emscripten 编译脚本（`wasm/build.sh`）；在未编译 `.wasm` 时通过 `frontend/js/adapters/wasmAdapter.js` 无缝切换至与 C 核心公式完全一致的 JS 镜像引擎（界面右上角如实显示 `js-mirror` / `wasm` 状态）
- **多线程调度**：`frontend/js/workers/dispatch-worker.js`（Greedy Feasible → Local Search Best Found，支持随时点击 **Stop Optimization** 并保留最佳可行解）
- **数据库与持久化**：
  - `database/migrations/` 提供完整 SQLite 版本化 Schema 与 Migration（已通过 Python `sqlite3` 实测验证）
  - 前端 `db-worker.js` 探测 OPFS 能力，为 `@sqlite.org/sqlite-wasm`（`opfs-sahpool`）提供接口；V1.0 开箱运行使用浏览器本地持久化 + 一键 JSON 备份导入/导出，确保零外部依赖即可在 macOS 本地直接运行
- **地图与里程**：Leaflet + OpenStreetMap（在线自动加载瓦片）+ 内置离线美国本土 Lower 48 GeoJSON SVG 降级渲染 + 本地预置已核验加州 5 城公路里程矩阵（严禁静默退化为直线距离）

## 3. 目录结构
- `frontend/` — 四大模块界面、ES Modules、Worker、WASM 适配层
- `core/` — 纯 C11 核心（`cost.c`、`allocation.c`、`dispatch.c`）与原生单元测试（`tests/test_core.c`）
- `wasm/` — Emscripten C11 → WebAssembly 编译脚本 `build.sh`
- `database/migrations/` — SQLite 版本化迁移脚本（`001_initial_schema`、`002_seed_ca_terminals`）
- `data/` — 加州 5 枢纽、10 对双向公路里程、初始车型参数与 Lower 48 离线边界 GeoJSON
- `scripts/` — 零依赖 Node.js 静态 HTTP 服务器（`serve.js`）
- `tests/` — JS 业务逻辑集成测试与 SQLite Migration 自动化测试
- `user-data/` & `backups/` — 用户数据与备份预留目录（`.gitignore` 忽略）
- `start.command` — macOS 双击启动脚本

## 4. 环境要求（macOS Intel / Apple Silicon）
- 现代浏览器（Chrome / Safari / Edge / Firefox）
- **Python 3**（macOS 自带或 Command Line Tools，用于 `start.command` 与数据库测试）
- **Node.js >= 18**（可选，用于 `npm start` 与 JS 测试）
- **GCC / Apple Clang**（可选，用于编译运行 `core/tests/test_core.c`）
- **Emscripten (`emsdk`)**（可选，仅在需要将 C 核心编译为 `wasm/trucking_core.wasm` 时需要）

## 5. 启动方式（严禁直接双击 `file://` 打开）
### 方式 A：macOS 终端 / 双击启动
若从浏览器下载解压后遇到 macOS Gatekeeper 拦截，可先在项目目录执行：
```bash
bash start.command
```
（或移除隔离属性一次：`xattr -d com.apple.quarantine start.command && chmod +x start.command`，之后即可双击启动。）

### 方式 B：Node.js 启动
```bash
npm start
```
然后访问 `http://127.0.0.1:8000/frontend/`。

## 6. 数据存储位置、备份与恢复
- 浏览器内默认数据保存在当前 `localhost:8000` 源的本地存储中（与程序代码完全分离）。
- 点击顶部 **Export Backup** 可将全部设置、车队、位置历史、订单与不可变调度快照导出为 `.json` 备份文件，建议保存到 `user-data/` 或 `backups/` 目录。
- 点击 **Import Backup** 可恢复历史备份，系统会自动校验结构并执行必要的版本迁移，不会丢失历史记录。

## 7. 功能说明与初始数据（含 V1.0.2 更新）
- **Dealer**：直接点击 **Acquire to HQ** 获取车辆（自动分配默认编号并生成 `SIM-` 模拟 VIN），不再需要在 Dealer 中提前填写编号。
- **Fleet**：每辆设备的 **Unit #** 均可直接在列表中编辑并点击 **Save #** 随时修改（自动校验非空与唯一性）；支持位置手动调整与历史记录、归档（不物理删除）。
- **Operations**：
  - 待调度订单（Open Orders）列表支持 **Delete** 移除超运力或录入错误的待调度订单（已完成订单仍受保护不可删除）。
  - **Dispatched Trips** 调度表会将牵引车空驶调头段单独列出为 **Bobtail** 行（例如 `SF → SAC Loaded`、`SAC → LA Bobtail`、`LA → SF Loaded`），分别核算各段收入、司机成本、燃油成本与估算利润；负利润统一显示为 `-$491.75` 格式。
- **初始车型**：
  - Tractor：`2018 Freightliner Cascadia Day Cab`（Detroit DD13 450 HP / DT12 / 6x4 / 双 80 gal，MPG `5.9` 为 Fuelly 估算，Curb Weight `16,800 lbs` 与 MSRP `$135,000` 明确标记为 `Estimated`）
  - Trailer：`Utility 4000D-X Composite (53 ft Dry Van)`（注：Utility 早期 `3000D-X` 为 2000 年代旧款干货厢，现已由官网提供完整规格的 `4000D-X Composite` 替代；空重 `12,380 lbs`、容积 `4,066 cu ft`、估算 `26` 个 48×40 托盘位）
- **默认经济参数**（可在 Settings 随时修改，不影响历史调度快照）：柴油 `$3.80 / gal`、Driver CPM `$0.65 / mi`、Rate `$0.00010 / lb / mi`。

## 8. 测试命令
```bash
npm run test:c    # 编译并运行纯 C11 核心单元测试
npm test          # 运行 JS 业务逻辑、约束、Consist 与备份集成测试
npm run test:db   # 运行 SQLite Migration UP/DOWN 与约束测试
```

## 9. 已知限制
1. 本交付包未预编译 `wasm/trucking_core.wasm`（当前打包环境未安装 Emscripten `emsdk`）；前端运行时使用与 C 核心逻辑完全一致的 JS 镜像引擎并在界面状态栏如实标注 `js-mirror`。
2. 浏览器内暂未内置 `@sqlite.org/sqlite-wasm` NPM 二进制包；SQLite 完整表结构与迁移脚本已在 `database/migrations/` 中实现并经过 Python `sqlite3` 实测验证。
3. 离线状态下自动切换为内置 Lower 48 GeoJSON SVG 地图；联网时自动加载 Leaflet + OpenStreetMap 瓦片。
4. 仅支持 California 5 个枢纽间 `Dry Van` 运输；未实现银行账户、贷款、HOS、维修、保险、Hazmat 与 Double Pup 实际调度（已在数据模型中预留 `consists` 与 `consist_members`）。

## 10. 后续规划
- Phase 2：安装 `emsdk` 编译 `.wasm` 二进制并接入 `wasmAdapter.js`；集成 `@sqlite.org/sqlite-wasm`（`opfs-sahpool`）。
- Phase 3：正式空车调拨（禁用 Fleet 直接改位置）、车辆气动/冷机选配、Double Pup / Dolly Consist 实际调度。
- Phase 4：司机管理、HOS、维修、保险、完整财务、LTL、Hazmat 与 PWA/iPad 适配。
