# D5 对外接口和 SDK

[架构总览](../../architecture-design.md) · [产品原文 2.12](../../product/concepts/skills-applications-and-approval.md#对外接口) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-d5-external-work-delivery/design.md#决策记录)

**长任务交付规则已定稿（2026-11-19）。** 每个外部系统使用自己的调用密钥，只能向对它开放的员工派活，遵守该调用方的并发上限。调用方是系统身份，工作编号只用来定位其有权读取的工作。[产品 7.6 第 10 条](../../product/review/resources-and-ownership.md#第-10-条社区版部署在云端时是不是只给一个人用已定) · [A4 调用方身份](../foundation/a4-identity-and-tenancy.md) · [B3 任务执行](../core/b3-execution-runtime.md)

## 长任务受理与补取（D5-D01）

Teloa 受理后先返回工作编号，调用方可以把编号记在自己的工单上。回调可选。未配置或漏收回调时，调用方可随时按原工作编号查本轮状态，再按已交付的结果版本领取正文。即使之后又交付了新版，指定旧版本仍可取回当时那份结果。

现有 SDK 的 `startWork` 返回 `work.id`。若受理回包丢失，同一调用方用已保存的 `requestId` 和相同请求内容重试，可取回原工作编号。已有编号时，用 `getWork(workId)` 查状态，用 `getResult(workId, {version: resultVersion})` 取对应正文。需要补齐期间的状态变化时，用 `listEvents` 从上次处理成功的游标接着读。[SDK 调用约定](../../../packages/sdk/README.md) · [HTTP/OpenAPI 契约](../../../packages/sdk/openapi.json)

## 交付时点与回调重投（D5-D02）

该版正式结果对调用方可读时即算交付。回调告知状态变化，正文由调用方按版本读取。投递失败时只重投同一通知，工作状态和结果版本不受影响。现有签名回调在重投时沿用事件 ID，接收方可用它去重。[SDK 回调约定](../../../packages/sdk/README.md)

## 本人验收与版本可见性（D5-D03）

默认直接向调用方交付。对设为「由你验收」的调用方，员工提交本轮成果后，调用方先看到「待验收」。你验收通过时才开放这一版正文。若配置了回调，Teloa 此时才发送结果可取的通知，投递失败按 D5-D02 处理。[产品 7.6 第 1 条](../../product/review/task-acceptance.md#第-1-条自动派出的任务谁验收已定) · [C5 验收责任](../modules/c5-tasks-and-handoffs.md#谁能直接验收c5-d04)

首次提交时，验收通过前还没有可取的正文。若第一版报告已交付，第二版被退回，调用方在修改期间仍能按第一版的版本号取回原报告。即使指定第二版，也要等你验收通过才能读取其正文。

## 现有实现与待实施范围

现有 SDK 将 `succeeded` 用于本轮执行成功，结果中的 `review` 记录交付复核。当前后端检查调用方身份及读取权限后即可读取已保存的版本。按调用方设置本人验收、展示「待验收」及按验收决定开放每版正文仍待实施。后续需核对状态查询、回调与结果读取三处开放时点一致。[SDK 状态定义](../../../packages/sdk/README.md) · [调用方设置](../../../packages/backend/src/work/employee-integrations.ts) · [工作与结果读取](../../../packages/backend/src/work/employee-api-work.ts)
