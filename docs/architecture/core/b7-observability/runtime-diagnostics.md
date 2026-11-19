# B7 平台和 Teloa Node 运行诊断（B7-D02）

[B7 总览](../b7-observability-and-audit.md) · [执行与会话编号](../b0-domain-contract.md) · [Node 协议](../../foundation/a2-teloa-node/node-protocol.md)

平台负责串起派发、Node 连接、进度与回执的排障线索。平台和 Node 分别在自己所在环境记录结构化日志。同一次工作沿用 `executionId`，结合节点、阶段、时间和错误摘要，能查出最后一个已确认步骤及报告它的组件。

基本健康检查区分平台及其必要依赖是否可用、指定 Node 是否在线。某个 Node 离线时，平台仍可提供已同步的记录，在途动作按 B3 待核对。Node 在线但模型正在退避时，显示模型请求所处的状态。两种情况各有处理依据。[B3 故障恢复](../b3-execution/recovery-and-retries.md) · [B6 模型请求退避](../b6-models/request-backoff.md)

本地和云端部署均可依靠部署内日志与基本健康检查排障。需要跨服务指标或追踪时，再按 A0 的可选方向接入 OpenTelemetry 等收集工具。[A0 组件策略](../../foundation/a0-component-policy.md)
