# A7 骨架里程碑（A7-D10）

骨架是安全运营之前的内部工程验收。用一个助手、一种已授权且设为「每次确认」的工具、一个能按操作编号查询结果的测试目标，验证从网页到 Agent 再回到网页的整条路径。团队包、告警源和看板在[首个可用里程碑](a7-first-delivery.md#首个可用里程碑)验收。

2026-11-25 已归档。八项验收的命令、回执和资源用量见[骨架核验](../../../openspec/changes/archive/2026-11-25-establish-execution-skeleton/verification.md#归档核验--2026-11-25)。三个现行规范分别约束[助手对话](../../../openspec/specs/assistant-conversation-execution/spec.md)、[后台执行与批准](../../../openspec/specs/approved-background-execution/spec.md)和[Node 断线恢复](../../../openspec/specs/node-execution-recovery/spec.md)。

## 一条走完的路径

| 步骤                                 | 通过的依据                                                                                                                                                                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 登录并和助手对话                  | 从干净的默认 Compose 部署登录工作台。平台将消息交给助手私有环境的 Teloa Node，经 DSH 适配器调用固定版本 DSH 和可用模型。浏览器经平台 SSE 看到逐步输出，刷新后从平台读回同一条已确认回复。                                        |
| 2. 交办一次需要批准的后台操作        | 在同一对话请助手向测试目标登记一条记录。只为这次明确的后台执行启动真实 Temporal Workflow，由可信 Worker 经平台派发。平台展示本次工具、目标及参数范围，批准前查不到这条记录，用户本人批准后才允许写入。普通聊天沿用直接执行路径。 |
| 3. 在动作已发生、回执未到时断开 Node | 网页仍能读到原对话和审批，显示结果待核对。Node 重连后重新认证，沿原执行号、操作编号查回同一条记录，补齐回执。测试目标只有一条记录，工作台只显示一次结果。另用查不到结果的情形验证会保留「待核对」。                              |

骨架第一批先接入[新包依赖检查](a6-rewrite-package-boundaries.md)和[模拟 Node](../core/b8-evaluation/simulated-node.md)，平台与工作台可先离线联调。骨架通过还需在真实平台、Node、DSH、模型、Temporal/Worker 和浏览器上走完上表，保留版本、关联编号和可回查的测试结果。[执行接口](a1-execution-contract.md) · [Node 重连](a2-teloa-node/node-protocol.md) · [工作台事件流](../entrypoints/d1-workbench-events.md)

## 同一步测默认部署内存

记录默认 Compose 就绪且空闲时的整组内存，以及跑上述一次后台执行时的峰值。列出平台、PostgreSQL、Temporal、Worker、助手环境与 Node/DSH 的用量、实际就绪的团队环境数、机器配置、模型服务位置和测量口径。本机模型单列并说明是否计入整组。多团队增量继续按 A0 验证。**4 GB 是探索目标**，初次结果随骨架验收留档，资源需求按实测发布。[A0 容量验证](a0-capacity-and-validation.md#temporal-组合补充) · [B3 编排成本](../core/b3-execution/temporal-orchestration.md)
