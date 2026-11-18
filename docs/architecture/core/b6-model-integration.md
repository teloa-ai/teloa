# B6 模型接入

[架构总览](../../architecture-design.md) · [产品 6.2](../../product-concepts-and-boundaries.md#62-开箱内容已定) · [本轮确认记录](../../../openspec/changes/archive/2026-11-18-finalize-b6-model-integration/design.md#决策记录)

**四项架构方向已定（2026-11-18）。** 用户在平台设置模型，Teloa Node 通过 DSH 从执行环境调用模型服务。社区版沿用 DSH 单引擎、平台默认托管凭据及用户可选环境自管凭据的设计。[Node 的引擎与模型职责](../foundation/a2-teloa-node/overview.md#引擎模型和外部能力node-d02)

| 决议                                                   | 定稿方向                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| [B6-D01 主模型](b6-models/primary-model.md)            | 工作空间有默认模型，员工可单独指定。满足任务能力要求且 Node 可达的本地模型也能担任主模型。 |
| [B6-D02 辅助能力](b6-models/auxiliary-capabilities.md) | 标题和建议可用轻量模型，视觉、语音和资料检索按各自用途接入。                               |
| [B6-D04 模型请求退避](b6-models/request-backoff.md)    | 用户设置重试次数和等待时间。临时故障仅重试当前模型请求。                                   |
| [B6-D05 用量与费用](b6-models/usage-accounting.md)     | Node 按实际调用回报用量，平台去重汇总，区分实报费用、估算和未知。                          |

原则层面已收口。模型能力、退避默认值和费用计量覆盖范围随实施验证。
