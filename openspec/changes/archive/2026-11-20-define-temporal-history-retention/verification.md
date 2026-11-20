# Verification

2026-11-20，基线 `dd052b4f`。本次验证 B3-D08 的选值依据及其在相关架构文档中的一致性。

## Temporal 如何计算保留期

- 官方文档将保留期定义为命名空间中已关闭 Workflow Execution 的保留时间。重放所需的是当前 Run 的事件历史。30 天是本次为 Teloa 选定的部署默认值。[Temporal Server 保留期](https://docs.temporal.io/temporal-service/temporal-server#retention-period) · [Workflow 重放](https://docs.temporal.io/workflows#how-workflow-replay-works)
- 核对 Temporal Server v1.31.5 的 `GenerateDeleteHistoryEventTask`，其清理时间按关闭时刻加保留期和调度抖动计算，再登记删除任务。该版本用来核实上游行为，本轮未选定 Teloa 的发行依赖版本。[上游清理任务](https://github.com/temporalio/temporal/blob/v1.31.5/service/history/workflow/task_generator.go#L347-L357)

## 仓库与文档检查

- 用 `git grep` 检查现有 Compose、依赖清单、锁文件、配置及脚本，未找到 Temporal Server、SDK 依赖或业务命名空间初始化配置。
- 对照 B2 与 B7 核验审批决定、操作摘要和回执的归属，对照 A3 与 A7 核验同一恢复点、在途流程和外部结果的处理。C11 已定的成果保留期限继续适用。
- `python3 check_links.py` 检查 164 份现行文档的相对链接、章节锚点、英文命名和从文档首页的可达性，全部通过。`node render.cjs` 在 Chrome 中以明暗两种主题渲染 21 张 Mermaid 图，全部通过。
- `openspec validate define-temporal-history-retention --strict`、`openspec validate --all --strict`、`pnpm check:quality --base dd052b4f` 和 `git diff --check` 通过。

## 后续运行验收

首次接入 Temporal 时检查实际命名空间的保留期，验证已关闭历史清理后的业务查询与重复回执，再用一致备份恢复长时间等待审批的运行并核对外部结果。本次未部署服务或执行清理、重放及恢复演练。
