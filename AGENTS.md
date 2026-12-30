# AGENTS.md

## 项目基线
- **版本**：Trucking Simulator `V6.2.12`（`Schema v21`，`frontend/index.html` 入口 `js/app.js?v=6.2.12`）
- **UI 徽章**：顶栏 UI 徽章固定只显示大版本（`V5`）
- **路网规模**：`data/roads/states/ca.json` 当前为 **496 节点 / 1,076 有向边**

## 禁止事项
- 绝不修改或删除 `user-data/` 和 `backups/`
- 纯讨论回合不改动代码
- 未经明确批准，不要实现 `project-docs/ROADMAP.md` 中列出的延期功能

## 开发与缓存规范
- 做小步增量改动，保持现有功能稳定
- 修改 `frontend/js/services/engineService.js` 后，必须同步检查并更新 `frontend/js/workers/dispatch-worker.js` 中的 `?v=` 缓存参数
- 涉及车辆/配件价格时统一使用新车 `msrp_usd`，并标明来源（`Verified` / `Estimated` / `User Defined`）
- 保留 Tanker 挂车的 `Clean` / `Dirty` 徽章
- 每次功能改动后同步更新 `README.md`、`CHANGELOG.md` 和相关 `project-docs/`

## 验证要求
- 每次改完代码后必须运行：
  - `npm test`（当前基线 `54/54`）
  - `npm run test:c`（当前基线 `17/17`）
  - 涉及数据库/迁移时运行 `npm run test:db`
- 回复中必须汇报实际测试结果，并提供可直接复制的单行 `git commit -m "..."` 建议

## 协作偏好
- 项目主人是大一 CS 学生，解释尽量简短直白、少绕弯子

## 核心文档索引
- 项目总览：[README.md](README.md) · 变更记录：[CHANGELOG.md](CHANGELOG.md)
- 会话交接：[project-docs/SESSION_HANDOFF.md](project-docs/SESSION_HANDOFF.md)
- 路线图（含延期清单）：[project-docs/ROADMAP.md](project-docs/ROADMAP.md)
- 架构与开发规则：[project-docs/ARCHITECTURE.md](project-docs/ARCHITECTURE.md) · [project-docs/AI_DEVELOPMENT_RULES.md](project-docs/AI_DEVELOPMENT_RULES.md)
