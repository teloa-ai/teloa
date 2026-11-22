# 分批计划的验证记录

## 本轮范围

2026-11-22，以当前工作区 `47f474d2` 为起点，核对已有工程骨架、前端逐页清单与新编制的[后端总计划](../../../docs/architecture/foundation/a7-refactor-plan/index.md)。验证对象是规划文档、依赖关系、来源引用和 OpenSpec 结构。产品运行证据由对应实施批次补入。

## 已执行

- `openspec validate --all --strict` 通过四份活动变更及一份正式规范。`openspec status --change integrate-community-backend --json` 显示提案、设计、增量规范和任务四项规划材料齐备。
- `openspec instructions apply --change integrate-community-backend --json` 只读核对任务统计，为 0/29。骨架、前端与本变更按各自清单记录进度。
- 对总表、Mermaid 依赖图和任务分组作交叉检查。9 批、10 条直接依赖，无循环。两组并行批次均有明确的汇合点。五个增量规范目录与提案逐项匹配，每项都有对应的实施任务和可检验场景。
- 按当前七份前端清单的显式锚点对照交接表，53 行各出现一次。模块归属表覆盖架构总览的 35 项。与 `git show 47f474d2:<路径>` 中的任务行逐行比较，骨架原有 13 项、前端原有 16 项全部原样保留。另核对了 SK-01 至 SK-08 的八个验收锚点。
- 用 Python 核查 195 篇架构和产品等项目文档、现行 OpenSpec 与指向它们的本地 Markdown 引用。检查 2,763 个出向引用和 106 个来自范围外的入向引用，文件和锚点均可解析。所有项目文档均可从文档导航抵达，文件名检查通过。
- `pnpm check:quality --base 47f474d2` 检查本次 26 个规划文件并通过。提交前另用 `git diff --cached --check` 检查暂存内容。

## 留待实施

实际启动、数据库恢复、真 Node/DSH/Temporal 执行、浏览器逐页对照、容量与安全运营端到端验收均留在[相应批次](tasks.md)。后续按批记录版本、命令、对象号、预期与实测、异常分支和签署提交号。涉及实际环境的记录只提交可公开的合成数据和脱敏结论。

## R01 骨架交接 · 2026-11-22

从全新 Compose 重新验证固定版 DSH、DeepSeek 官方默认模型、Firefox、PostgreSQL、Temporal 和可信 Worker。工作台能从原输入框交谈，并从同一对话明确交办、本人批准、在 Node 断线后核对原操作。离线脚本使用相同的 Node 协议和真实 PostgreSQL。R02 可复用工作空间、Node 归属、请求去重及批准接口。[八项验收与可复现证据](../establish-execution-skeleton/verification.md)
