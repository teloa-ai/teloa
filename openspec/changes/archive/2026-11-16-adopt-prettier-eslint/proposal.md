# Proposal

## Why

A6 已确认自动检查格式、类型与依赖边界。当前仓库有严格 TypeScript 检查和测试，但缺少统一格式化与 Lint；用户本轮选择接入 Prettier 和 ESLint，让不同开发者与 AI 使用同一套规则。

## What Changes

- 固定 Prettier、ESLint 及必要的 TypeScript 支持和冲突消除配置，更新开发依赖与锁文件。
- 提供格式化、Lint、全量审计及改动文件的统一检查命令，在现有 CI 中执行增量检查。
- 添加有针对性的验证，确保格式错误、代码错误、无改动与异常基线得到正确处理。
- 在 A6 下独立记录工具职责、使用方法与渐进纳入旧代码的方式，更新开发入口。

## Capabilities

### New Capabilities

无。本次为开发工具接入，设置 `skip_specs: true`，不引入产品能力规范。

### Modified Capabilities

无。沿用 `development-governance` 的范围确认与实际验证要求。

## Impact

影响根开发依赖、锁文件、工具配置、质量检查入口、测试、CI 和关联文档。不改业务行为，不批量格式化旧源码，不修改 README、DSH 固定基线或运行时依赖；dependency-cruiser 不在本次接入范围。

## 依据与范围

- 依据：[A6 工程规范](../../../../docs/architecture/foundation/a6-project-structure-and-ai-development.md)第 4、6 条，以及现行开发协作规范。
- 确认：2026-11-16 本次对话，用户：“我认为可以接入Prettier 和 ESLint”。配置细节属于 A6 已授权的普通实现选择。
- 验收：工具能运行、拒绝代表性错误，增量检查覆盖新文件与修改文件，CI 使用明确比较基线；不把旧代码全量通过作为本次验收前提，保留全量审计入口与实际结果。
