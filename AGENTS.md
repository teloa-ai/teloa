# Teloa 项目协作与开发规则

## 开始工作

- 项目文档使用英文文件名；正文保留必要的代码标识和 OpenSpec 结构关键字。
- 先读 [文档导航](docs/index.md) 和 [开发流程](docs/development-workflow.md)，再读与任务有关的设计、活动变更和源码。
- 产品依据是 [产品概念与边界梳理](docs/product-concepts-and-boundaries.md) 中的已定条款和决议。[定稿摘要](docs/product-concepts-summary.md) 供定位章节；有冲突时回到原文。
- [软件架构设计总览](docs/architecture-design.md) 指向 `docs/architecture/` 中按类别组织的独立议题文件。只采用明确已定的结论；具体确认范围与未决事项以对应议题、决议和活动变更记录为准，示意目录或候选方案不等于已批准设计。
- 核对当前 Git、代码和配置。旧设计、历史验收和记忆能提供背景，不能单独证明当前行为；已确认的目标也不代表已经实现。

## 决策与授权

- 遇到未覆盖的产品行为、与已定设计冲突的需求或重要架构取舍，先列明问题、选项、影响和建议，请用户明确决定；确认后再实施依赖该决定的部分。可以继续不依赖该决定的工作。
- 用户在当前或此前对话中已经确认的范围继续执行，不重复请求许可。普通实现细节由 AI 自主处理；用户沉默、AI 建议、生成的提案和勾选的任务都不等于用户批准。
- 在变更的 `design.md` 记录决定、范围、理由、确认人、日期和可追溯来源。对话确认可记录日期与原话摘录，不虚构确认记录。
- 用户的新指示改变旧决定时，同步正式设计及摘要，保留替代关系。新增重要决策只暂停受影响部分，不将旧授权扩大到新范围。
- 讨论时先给出适合当前项目的建议，用易懂的语言说明理由与代价，再列出真正需要用户决定的事项；建议未获确认前保持“建议”状态。

## OpenSpec 与文档

- 非平凡功能、重构和行为变更使用 OpenSpec：明确设计依据 → 提案、规范和设计 → 解决重要未决项 → 实施 → 验证 → 同步规范并归档。操作见 [开发流程](docs/development-workflow.md)。
- 简单错字、链接或已定规则下的局部修复可直接处理，仍需保留适当的验证和提交记录。是否需要决策取决于影响，不取决于改动行数。
- 项目背景与生成规则在 [openspec/config.yaml](openspec/config.yaml)；已完成的规范在 [openspec/specs](openspec/specs)，活动变更在 [openspec/changes](openspec/changes)。
- 分开记录方案确认、实施进度和验证结果。不得把未来产品目标批量标成已实现，也不得用旧验收结果代替本轮验证。
- 架构讨论每项独立成文，按议题类别归入文件夹；总览只保留导航和状态。较大议题继续拆专题并互相链接，避免把详细讨论不断追加到一个总文档中。
- 每项产品或架构决定只在一篇正式设计里写全，其他现行文档链接到具体章节，必要时最多附一句概述。改规则先改正式出处，再核对引用。历史决策和验收保留当时事实。
- 交付前同步授权范围内受影响的正式设计、摘要、导航和使用说明。用户明确暂缓的文档记录为待同步项。历史资料移出当前目录时由 Git 保留原始时间、基线和结论，清理范围内的失效引用；不得把旧结果改写成新验证。
- 官方生成的 `.agents/skills/openspec-*` 及 `.claude/skills` 由 CLI 维护，不手改；项目约束写在本文件、配置和流程文档中。

## 实施、验证与交付

- 工程结构遵循 [A6 工程规范](docs/architecture/foundation/a6-project-structure-and-ai-development.md)。在已定职责和边界内自主设计目录、函数、接口字段及检查工具，必要细节与验证留在对应变更；影响产品、权限、数据归属或重要架构选择时按决策规则处理。
- 重写期间，新包建在 `packages/teloa/` 下。旧包只作参考，新代码不得导入旧包。要复用旧部件，先按新契约审查，再迁入对应新包并通过测试。跨层和跨领域只用公开入口，骨架阶段把导入限制接入 ESLint 和 CI。[新旧包与依赖方向](docs/architecture/foundation/a6-rewrite-package-boundaries.md)
- 按当前代码确认实现事实，命令以 `package.json`、README 和各包说明为准；保持 `config/` 中固定的 DSH 基线，遵守 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 跨模块开发先读[四份开工设计](docs/architecture-design.md#开工前的四份设计)及[实施条件](docs/architecture/implementation-conditions.md)。编写或变更 Temporal Workflow 须保持历史可重放，第一批实现即在 CI 使用代表性历史验证，详见 [B3](docs/architecture/core/b3-execution/temporal-orchestration.md)。
- 接口变更同步契约、客户端和后端测试。按影响范围选择有意义的验证；文档修改检查内容、链接和工具配置，不必运行无关的完整产品测试。
- 格式与代码规则使用 Prettier、ESLint，提交前按 [A6 工具专题](docs/architecture/foundation/a6-code-quality-tooling.md)执行 `pnpm check:quality`；验证分支已有提交时指定比较基线。旧代码按改动文件逐步整理，不把全量历史问题混入无关功能。
- 在变更的 `verification.md` 记录实际命令、结果、需求对应关系、偏差和未运行项。OpenSpec 校验通过只代表规范结构合格，不能证明产品行为或用户批准。
- 服务部署按项目部署配置及授权执行。不得提交凭据、运行数据和个人配置。
- 完成功能开发后必须 Git commit；采用 Conventional Commits，并通过 `git commit -s` 添加 DCO 签署。推送、合并、发布和部署按授权执行。
- 最终交付说明改了什么、为何改、实际验证结果、未完成事项及提交编号；不把未执行的操作写成已完成。
