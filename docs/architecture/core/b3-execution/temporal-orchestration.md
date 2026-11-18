# B3 Temporal 编排边界

[B3 总览](../b3-execution-runtime.md) · [部署拓扑](../../foundation/a2-deployment-topology.md) · [恢复与重试](recovery-and-retries.md)

状态：**选型与原则已确认（2026-11-18，B3-D01）；具体实现和运行验证后续再做**。来源见[决策记录](../../../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录)。

## 职责分工

采用 Temporal 管理需要持续推进、等待和恢复的任务流程。平台保留业务规则，通过可信侧的 Teloa 编排 Worker 使用 Temporal，并经既定 Node 接入层派发执行；Node 经 `harness-dsh` 调用 DSH。

| 部分              | 负责什么                                                                            |
| ----------------- | ----------------------------------------------------------------------------------- |
| Teloa 平台业务层  | 任务定义与业务状态、用户操作、授权审批、额度、成果和验收；业务主数据仍在 PostgreSQL |
| Temporal 服务     | 持久化流程历史与运行进度，支持等待、计时、重试和故障后的流程恢复                    |
| Teloa 编排 Worker | 在平台可信侧运行流程编排代码，衔接业务规则、Node 派发与事件，推进和核对任务         |
| Teloa Node / DSH  | 在绑定环境中实际运行 Agent、工具和原生会话，回报执行状态、结果与可计量消耗          |

Temporal 服务保存历史，应用 Worker 执行编排代码；这两个职责不等于必须新建两个 Teloa 微服务。物理进程、容器数量和具体包目录随实施确定。普通对话不因此强制变成业务任务。

## 接入原则

- 首先承接派发、等待、审批、交付和验收等任务阶段，保留 DSH 的 Agent 循环，不把每次模型思考改写成独立业务流程。
- Node 调用、数据库访问等外部操作经 Activity 或相应适配入口执行，保持 Workflow 的可重放要求；不直接把整段 DSH 执行包成可以无条件自动重跑的步骤。
- 使用稳定的执行关联核对重复派发，连接重试先查询或接续原执行；具体 Workflow 标识与任务、执行记录的映射留实施，不预定一一对应。
- 平台业务状态与流程进度沿统一路径推进并核对，避免两边各自改成不同结论；持久投递、状态同步和故障处理机制须在实施时验证，不假设跨服务天然事务一致。
- 审批决定先经平台核验，Node 事件先经既定接入校验；Temporal 不替代用户身份、节点归属或工具授权。Node 无须直接接入 Temporal，也不得因此获得平台控制端或 Temporal 管理凭据。
- 业务凭据继续按 A5 管理，不把明文秘密随意写入流程参数、历史或日志。执行环境自管凭据的选择不扩大平台控制端授权。

## 运行与数据成本

Temporal 服务和可信 Worker 职责纳入默认目标运行组合，属于核心依赖；不同时预建另一套可随意切换的自研任务引擎。A0 的可选记忆服务规则保持不变。

流程历史是需持久保存的运行数据，纳入 A3 备份与 A7 恢复。业务主库、流程历史、Node/DSH 数据需要能相互对应；恢复流程不代表外部副作用、浏览器或 Shell 进程已恢复。具体存储后端、服务版本、资源要求和兼容范围后续确定并验证。

## 本轮交付边界

Temporal 已确认采用，不再是候选；本轮不安装、不编写 Workflow/Activity、不运行概念验证或故障测试。选型确认与接入验证分别记录，不能以文档归档宣称运行能力已经交付。

技术依据：[Temporal Event History](https://docs.temporal.io/encyclopedia/event-history)、[Activity 幂等性](https://docs.temporal.io/activity-definition#idempotency)、[生产部署说明](https://docs.temporal.io/production-deployment)。这些资料说明组件行为，不代替本项目的用户确认或运行验证。
