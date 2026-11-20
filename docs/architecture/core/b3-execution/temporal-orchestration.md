# B3 Temporal 编排边界

[B3 总览](../b3-execution-runtime.md) · [部署拓扑](../../foundation/a2-deployment-topology.md) · [恢复与重试](recovery-and-retries.md)

状态：**选型与原则已确认（2026-11-18，B3-D01）**。来源见[决策记录](../../../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录)。

## 职责分工

采用 Temporal 管理需要持续推进、等待和恢复的任务流程。平台保留业务规则，通过可信侧的 Teloa 编排 Worker 使用 Temporal，并经既定 Node 接入层派发执行；Node 经 `harness-dsh` 调用 DSH。

| 部分              | 负责什么                                                                            |
| ----------------- | ----------------------------------------------------------------------------------- |
| Teloa 平台业务层  | 任务定义与业务状态、用户操作、授权审批、额度、成果和验收；业务主数据仍在 PostgreSQL |
| Temporal 服务     | 保存进行中 Run 的进度和重放所需历史。关闭后的在线历史按 Namespace 保留期清理        |
| Teloa 编排 Worker | 在平台可信侧运行流程编排代码，衔接业务规则、Node 派发与事件，推进和核对任务         |
| Teloa Node / DSH  | 在绑定环境中实际运行 Agent、工具和原生会话，回报执行状态、结果与可计量消耗          |

社区版业务 Namespace 默认保留已关闭 Run 的历史 30 天，业务事实与审批按平台业务库查询。[B3-D08 历史保留与备份用途](history-retention.md)

应用 Worker 执行编排代码。物理进程、容器数量和具体包目录随实施确定。普通对话不因此强制变成业务任务。

## 接入原则

- 首先承接派发、等待、审批、交付和验收等任务阶段，保留 DSH 的 Agent 循环，不把每次模型思考改写成独立业务流程。
- Node 调用、数据库访问等外部操作经 Activity 或相应适配入口执行，保持 Workflow 的可重放要求；不直接把整段 DSH 执行包成可以无条件自动重跑的步骤。
- 一次需要后台编排的执行默认对应一个逻辑 Workflow。定时持续计划通过 Temporal Schedule 分次启动新执行，单次执行的审批等待可留在原流程。按执行号去重，Run 号仅记作引擎关联。错过触发与重叠遵循 [B5 调度规则](../b5-events/schedule-recovery.md)，历史数据恢复另按[回查规则](../b5-events/data-backfill.md)处理。
- 平台业务状态与流程进度沿统一路径推进并核对，避免两边各自改成不同结论；持久投递、状态同步和故障处理机制须在实施时验证，不假设跨服务天然事务一致。
- 审批决定先经平台核验，Node 事件先经既定接入校验；Temporal 不替代用户身份、节点归属或工具授权。Node 无须直接接入 Temporal，也不得因此获得平台控制端或 Temporal 管理凭据。
- 业务凭据继续按 A5 管理，不把明文秘密随意写入流程参数、历史或日志。执行环境自管凭据的选择不扩大平台控制端授权。

## 运行与数据成本

Temporal 服务和可信 Worker 职责纳入默认目标运行组合，属于核心依赖；不同时预建另一套可随意切换的自研任务引擎。A0 的可选记忆服务规则保持不变。

社区默认业务库与 Temporal 的持久化库及可见性库共用一个 PostgreSQL 实例，独立角色、迁移与版本。全实例一致备份及相关文件一起演练恢复，Temporal 部分用于接续在途流程，外部动作单独核对。

## 本轮交付边界

第一批 Workflow 实现即在 CI 使用代表性的已记录事件历史做重放测试。测试样本单独留存，使生产 Run 的历史过期后也能验证兼容性。涉及流程变化时核对新代码能否接续在途的旧历史，必要时做版本兼容处理。Workflow 编排可重放的步骤与判断，查库、模型、外部服务和 Node 调用放入 Activity，并按实际副作用处理重试。

[骨架里程碑](../../foundation/a7-skeleton-milestone.md)用真实 Temporal 服务与 Worker 推进一次需要审批的后台执行，并实测默认组合空闲内存与运行峰值。4 GB 是探索目标。若达不到，先比较实际开销，再另议是否评估 DBOS 等 PostgreSQL 持久流程方案。其事务能力只覆盖同一数据库事务内的写入与检查点。

[Temporal 重放测试](https://docs.temporal.io/develop/typescript/best-practices/testing-suite) · [Schedule](https://docs.temporal.io/schedule) · [DBOS 事务边界](https://docs.dbos.dev/typescript/tutorials/transaction-tutorial)
