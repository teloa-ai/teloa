# Tasks

## 1. 重构边界与产品依据

- [x] 1.1 新增 A7 重构边界专题并调整 A7 主文、产品原文和摘要；核对 A7-D01–D03、旧决定替代关系、功能目标保留与新架构后续数据保护的区分。

## 2. 工程入口与一致性

- [x] 2.1 同步 A1/A3/A6、产品映射、导航、决议和活动工程设计；核对分批开发不要求旧逻辑兼容、完成时清除旧实现，A5 开发条件保持原样，A7 其余议题仍待讨论。

## 3. 集成核验

- [x] 3.1 检查全部修改的内容、范围、本地引用和格式，运行 pnpm check:quality --base b14a0fbf、openspec validate --all --strict、git diff --check，在 verification.md 留存结果；确认 README、代码、依赖、运行数据与既有归档未改。

## Workflow follow-up

- 已归档文档变更并复核引用，结果见 verification.md；没有运行规范需要同步。
- 以 Conventional Commit 和 DCO 提交；代码重构与旧代码删除仍待后续实施，不推送、合并、发布或部署。
