# A6 编码质量工具

[A6 工程规范](a6-project-structure-and-ai-development.md) · [开发流程](../../development-workflow.md)

选型已确认：2026-11-16 用户选择接入 Prettier 与 ESLint，确认记录为 [A6-D05](../../../openspec/changes/archive/2026-11-16-adopt-prettier-eslint/design.md#决策记录)。接入已完成并归档，检查范围和局限见[验证记录](../../../openspec/changes/archive/2026-11-16-adopt-prettier-eslint/verification.md)。本专题记录工具使用，不替代产品设计、类型检查或行为测试。

## 分工与规则

- Prettier 统一缩进、换行、引号等格式；配置见根目录 `.prettierrc.json`。单引号、无分号、两空格、LF；100 列是换行参考值，不是所有行的硬上限。
- ESLint 使用 flat config，采用 JavaScript 与 TypeScript 的推荐规则，按 Node 和浏览器设置环境；`eslint-config-prettier` 关闭与格式化冲突的规则。
- 初期采用不依赖类型信息的 Lint；TypeScript 继续通过现有 `pnpm typecheck` 检查。遗漏 Promise 等类型感知规则尚未启用，不能声称已经覆盖。
- ESLint 检查新旧包、各层和业务领域之间的依赖方向。修改相关规则时运行 `pnpm test:quality` 核对允许与拒绝的样例。[A6-D06 导入边界检查](a6-rewrite-package-boundaries.md#导入边界检查)
- 依赖、产物、第三方兼容补丁、生成的 Skills 和测试夹具不参与通用格式整理；README 按现有决定暂缓。排除清单分别在 `.prettierignore` 和 `eslint.config.mjs`，不通过随意扩大排除范围隐藏新问题。

## 日常使用

安装依赖后，在仓库根目录执行：

| 命令                                | 用途                                                              |
| ----------------------------------- | ----------------------------------------------------------------- |
| `pnpm check:quality`                | 检查本地已暂存、未暂存以及未跟踪的新文件；没有改动时明确跳过。    |
| `pnpm check:quality --base <ref>`   | 检查与指定 Git 基线的共同祖先相比的改动，包含本地尚未提交的修改。 |
| `pnpm check:quality --all`          | 全量审计；初期可能报告未整理的历史问题，不等于本次改动失败。      |
| `pnpm format <file-or-directory>`   | 用 Prettier 格式化明确指定的文件或目录。                          |
| `pnpm format:check`                 | 单独执行全量格式检查。                                            |
| `pnpm lint`                         | 单独执行全量代码检查。                                            |
| `pnpm lint:fix <file-or-directory>` | 对指定范围执行 ESLint 可自动修复的规则，仍需审阅差异。            |

修改文件需要整个文件通过相应检查，不只检查新增行。旧代码随功能分批整理；格式调整尽量与行为变化分开。工具不能判断注释是否准确、业务规则是否正确，这些仍通过设计依据、测试和评审核验。

检查读取当前工作区内容，提交时应保持暂存内容与验证结果一致。仅执行默认命令不会重复检查已经提交的改动；复核整条分支时使用明确的 `--base <ref>`。

## CI 与验证边界

CI 使用同一配置，在 checks 分组按 PR 的目标分支 SHA 或推送前 SHA 执行增量检查；基线无效时失败，不能悄悄跳过。首次推送的全零基线使用全量模式。最终汇总检查继续要求所有分组成功，远程分支保护由仓库设置控制。

工具版本通过根开发依赖和锁文件固定。升级时核对 Node/TypeScript 兼容范围、运行检查入口测试，并检查规则变化；不顺带升级 DSH 或运行时依赖。
