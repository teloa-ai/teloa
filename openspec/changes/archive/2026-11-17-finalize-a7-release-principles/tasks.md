# Tasks

## 1. A7 原则与专题

- [x] 1.1 新增首次交付、版本组合、升级与恢复三个专题并定稿 A7 主文；逐条核对 A7-D04–D09、确认来源、实现未完成状态和 A5 显式开发条件，保留 A7-D01–D03 原有边界。

## 2. 关联文档同步

- [x] 2.1 同步重构专题状态、产品原文与摘要、映射、总览、导航、决议、B3 分工及活动工程设计；核对旧决议保留、当前入口不再把 A7 原则列为待讨论，企业版延后且未自动进入 B0。

## 3. 集成核验

- [x] 3.1 检查范围、内容一致性、相对链接与锚点，执行 pnpm check:quality --base d4dba0f3、openspec validate --all --strict、git diff --check，记录 verification.md；确认 README、代码、依赖、配置和既有归档未变。

## Workflow follow-up

- 已归档本变更并复核引用，结果见 verification.md；无运行规范需要同步。
- 以 Conventional Commit 和 DCO 提交；交付 A7 定稿与后续事项，不执行合并、升级、发布、推送或部署。
