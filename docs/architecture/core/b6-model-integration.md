# B6 模型接入

[架构总览](../../architecture-design.md) · [产品 6.2](../../product/community-edition.md#62-开箱内容已定) · [本轮确认记录](../../../openspec/changes/archive/2026-11-18-finalize-b6-model-integration/design.md#决策记录)

**模型选用、辅助能力、退避和计量已定，2026-11-20 补充调用位置与身份。** 助手和员工在各自执行环境经 Teloa Node 和 DSH 调用 Agent 主模型。平台辅助客户端直接调用所配模型，用于标题、建议、记忆提炼和每日简报的文本汇总。[Node 的引擎职责](../foundation/a2-teloa-node/overview.md#引擎模型和外部能力node-d02)

| 决议                                                             | 定稿方向                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [B6-D01 主模型](b6-models/primary-model.md)                      | 工作空间有默认模型，员工可单独指定。满足任务能力要求且 Node 可达的本地模型也能担任主模型。 |
| [B6-D02 辅助能力](b6-models/auxiliary-capabilities.md)           | 标题和建议可用轻量模型，视觉、语音和资料检索按各自用途接入。                               |
| [B6-D04 模型请求退避](b6-models/request-backoff.md)              | 用户设置重试次数和等待时间。临时故障仅重试当前模型请求。                                   |
| [B6-D05 用量与费用](b6-models/usage-accounting.md)               | Node 和平台客户端各报实际调用，平台去重汇总，区分实报费用、估算和未知。                    |
| [B6-D06 平台辅助模型调用](b6-models/platform-auxiliary-calls.md) | 限定服务身份、平台托管凭据、按来源记账，生成私聊标题无需转发正文到工作环境。               |

提供商字段、成组凭据、DSH 和平台的鉴权职责见[模型提供商与调用凭据](b6-models/provider-configuration.md)。

原则层面已收口。模型能力、退避默认值和费用计量覆盖范围随实施验证。
