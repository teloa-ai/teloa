# 工程骨架实施提案

## Why

安全运营是首个可用里程碑。在接入业务包和真实业务数据前，先证明一个人能在网页把工作交给助手、批准一次实际操作，并在 Node 掉线后查清结果。这条路径同时检验平台、Teloa Node、DSH 与 Temporal 之间的契约。[A7 骨架里程碑](../../../../docs/architecture/foundation/a7-skeleton-milestone.md)

## What Changes

- 让新平台独立启动，提供登录、助手对话和已确认消息的读取。首批新包即接入依赖检查，通过真实协议接入可离线回放的模拟 Node。
- 在默认 Compose 中接入助手私有环境里的真实 Teloa Node 和 DSH。工作台通过平台接收流式回复，并能在刷新或 Node 离线后读回历史。
- 用同一对话交办一次后台登记。由真实 Temporal 和可信 Worker 协调，用户本人批准后写入测试目标。在写入与回执之间断开 Node，再核对原操作。
- 将同一次真实运行的版本、执行和审批编号、目标端证据及默认部署内存一起留档。实施顺序和判定方法分别见[任务](tasks.md)和[验收标准](acceptance.md)。

## Capabilities

### New Capabilities

- `assistant-conversation-execution` — 登录用户经平台与所选助手环境对话，实时接收回复并读回已确认的内容。
- `approved-background-execution` — 用户明确交办的后台操作由可信编排协调，实际工具调用经过本人批准，动作与批准可分别核对。
- `node-execution-recovery` — 在配对连接上登记指令、确认持久事件，并在断线后按原操作查回结果或保留待核对。

### Modified Capabilities

无。沿用已生效的开发协作规范。

## Impact

后续实施涉及新工程包、平台和工作台入口、执行契约、Node 的 DSH 适配、PostgreSQL、Temporal/Worker、Compose 和 CI。测试使用合成数据和可独立查询的登记目标。安全运营团队包、正式工单和看板留给首个可用里程碑。其他部署方式与工作台功能按各自的交付批次验收。[四份开工设计](../../../../docs/architecture-design.md#开工前的四份设计) · [实施条件](../../../../docs/architecture/implementation-conditions.md)

本轮授权限于整理实施计划与验收标准。开工前的交叉核对没有发现需要用户再决定的产品行为或架构边界。[核对与决定来源](design.md)
