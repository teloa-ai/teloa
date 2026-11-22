# 工程骨架验证记录

## 计划核对 · 2026-11-20

审查基线为 `codex/openspec-workflow` 的 `d29cfd69`。对照 A7-D10、四份开工契约、B2/B3/B8，以及现有 workspace、Compose、CLI 和工作台入口，结论见[开工核对](design.md)。

本轮实际执行的文档检查如下。

- `openspec validate establish-execution-skeleton --strict` 通过。`openspec validate --all --strict` 检查两个活动变更和一份现行规范，三项通过。
- `openspec status --change establish-execution-skeleton --json` 显示四类规划文件齐备。`openspec instructions apply --change establish-execution-skeleton --json` 读取任务进度，13 项待办、0 项完成。
- 静态核对三份能力规范、六项要求、十二个场景、十三项任务与八个验收编号。检查 `docs/` 全部 173 篇文档、活动变更和协作规范的相对链接与标题锚点，并核对从其他文件指向该范围的引用，均有效。
- `pnpm check:quality --base d29cfd69` 检查本轮 11 份改动文件，格式通过。`git diff --check` 通过。

## 前端基准核对 · 2026-11-22

确认时当前工作区干净，`git rev-parse --short HEAD` 为 `61192a3b`。在该快照核对了工作台和公共组件目录、DSH 包版本清单和界面补丁。页面取材和验收使用 [D1 前端迁移基准](../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)。

用 `git cat-file -e` 核实五处取材路径，检查五处文档链接均指向 D1 同一章节。已跟踪文本中原先误用的基准引用已清理。`openspec validate --all --strict` 三项通过，`pnpm check:quality --base 61192a3b` 与 `git diff --check` 通过。

## 实施与运行证据

等待实施。当前没有可填入的产品运行、故障注入、Temporal 重放或内存实测结果。实施者按[八项验收标准](acceptance.md)逐项追加以下证据，注明偏差及未测原因。

| 验收                | 待登记的运行证据                                                                   | 状态   |
| ------------------- | ---------------------------------------------------------------------------------- | ------ |
| SK-01、SK-02        | 新包依赖与构建检查，独立平台的正常入口、身份和历史读回                             | 未运行 |
| SK-03               | 无 DSH 和模型凭据的 CI 回放、故障位置与连续回执                                    | 未运行 |
| SK-04、SK-05、SK-06 | 同一真实对话的流式输出、本人决定、目标写入、真实断线与读回。另附拒绝和不可核对用例 | 未运行 |
| SK-07               | 历史样本、Workflow 重放、审批通知恢复与业务库查询                                  | 未运行 |
| SK-08               | 整组和组件的内存采样、负载、版本与计入口径                                         | 未测量 |
