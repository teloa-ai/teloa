# Verification

日期：2026-11-15。变更基线：`a9ff2cfa`，实施分支：`codex/openspec-workflow`。本次验证对象是开发工具配置、共享协作规范及文档整理；没有修改产品运行代码或依赖。

## 交付与需求对应

| Requirement | 交付与核验依据 |
| --- | --- |
| 使用明确的设计依据 | AGENTS.md、项目配置和文档导航链接产品原文、摘要和架构议题；检查 A6 只将开发流程标为已定，其他方案继续待讨论。 |
| 重要未决事项先由用户决定 | 根规则、开发流程及 apply 指导写明先列选项再确认依赖部分；已有授权继续有效，普通实现细节无需重复批准。 |
| 决策可追溯且随范围变化更新 | design.md 保留 D01–D05 的用户决定、来源和范围；I01 的路径与保留策略明确被 D03、D04 替代，README 更新由 D05 暂缓。 |
| 分开记录设计、实施和验证状态 | 开发流程分别定义方案、实施、验证、归档状态；产品摘要注明不是完成清单，架构盘点注明历史基线。 |
| 完成与归档具有实际证据 | 本文件保留真实检查结果、待同步项和未执行范围；任务按实际完成标记，归档和 Git 提交作为后续步骤。 |
| 后续聊天能恢复工作上下文 | AGENTS.md、CLAUDE.md、docs/index.md、OpenSpec 规范和变更记录提供连续入口；检查共享 Skills 与相对链接。 |
| 共享规范适用于不同协作者 | docs 仅保留 5 个英文文件名；AGENTS.md 不含个人回复语言和分支前缀规则；按 D05 保持全部 README 原样并记录例外。 |

这些是流程文档与配置的一致性核验，不是对未来所有 AI 行为的自动化保证，也不是产品功能验收。

## 已执行检查

| 命令 / 方法 | 实际结果 |
| --- | --- |
| `openspec --version` | 退出 0，版本 `2.0.0`。 |
| `openspec context --json`、`openspec list --json`、`openspec status --change adopt-openspec-workflow --json` | 退出 0，使用本仓库 OpenSpec 根目录、`spec-driven` schema，四类规划文档均可识别。 |
| `openspec instructions <artifact> --change adopt-openspec-workflow --json`，分别检查 proposal、specs、design、tasks、apply、archive | 均退出 0；Python 解析 JSON 并断言正确根目录、新文档路径和共享规则。四类文档 rules 分别 2 / 3 / 3 / 2 条，apply / archive 指导分别 3 / 2 条，均实际注入。 |
| `openspec validate adopt-openspec-workflow --strict`、`openspec validate --all --strict` | 退出 0，变更规范通过严格校验。 |
| Python 3 一次性文件与链接检查 | docs 文件集合恰为 product-concepts-and-boundaries.md、product-concepts-summary.md、architecture-design.md、development-workflow.md、index.md，文件名均为英文；旧说明与审阅报告已经移除。 |
| Python 3 共享入口检查 | 7 项官方 Skills 的名称、Claude 相对链接、指南调用名称一致；CLAUDE.md 正确链接 AGENTS.md；AGENTS.md 不含个人回复语言或 codex 分支前缀要求。 |
| Python 3 Markdown 链接检查 | 归档前扫描 15 个文件、117 处相对引用，授权范围内无失效文件或锚点；现行开发协作规范为归档待生成目标，归档后另检。README 的 5 处暂缓引用单列如下。 |
| Git 暂存差异检查 | 所有 README 与基线一致；改动仅在规则、贡献指南、docs、OpenSpec 及生成 Skills 内，没有产品代码、锁文件或运行依赖改动。 |
| `git diff --cached --check` | 退出 0。检查中发现许可副本末尾多余空行，已清理并复检通过。 |

## 暂缓同步与未执行范围

按用户 D05“README文档先不要动”，以下原有引用保持原样，本轮不补回被 D04 明确删除的文档：

- 根目录 README.md：本地程序执行器、按需上下文两处旧文档链接。
- 根目录 README.zh-CN.md：对应的两处旧文档链接。
- packages/sdk/README.md：按需上下文一处旧文档链接。
- README 原有的三个版本 / Pro 规划也未修改；当前产品依据以产品设计的已定条款为准。

这些是用户明确暂缓的同步项，不报告为全部仓库链接通过。其他仓库、外部文档站及外部链接没有更新或全面检查。

本次没有运行产品 build、typecheck、完整单元测试、真实服务或浏览器验收，因为没有产品代码行为变更。没有执行部署、推送、合并或发布。OpenSpec CLI 和 profile 是本机开发工具设置，不是产品运行依赖。

## 归档后核验

- `TZ=America/New_York openspec archive adopt-openspec-workflow --yes`：退出 0，归档为 `2026-11-15-adopt-openspec-workflow`，新增现行 `development-governance` 规范的 7 条要求。
- `openspec validate --all --strict`：退出 0，现行规范 1 项通过、0 项失败；`openspec list --json` 确认活动变更为空。
- Python 比较归档增量与现行规范：Purpose、7 条要求及 13 个场景一致；归档元数据和 8 项已完成任务保留。
- 最终链接检查：17 个 Markdown 文件、117 处相对引用、10 处内部锚点，授权范围内没有失效引用；仅保留 D05 明确暂缓的 5 处 README 旧链接。
- 再次按字节比对根目录中英文 README 与 SDK README，均与初始 Git 基线一致。Git 提交作为交付步骤，提交编号由版本历史和交付回复提供。
