# B7 Agent 执行轨迹与上下文观察（B7-D04）

[B7 总览](../b7-observability-and-audit.md) · [平台工作台](../../entrypoints/d1-workbench-architecture.md) · [Node 暂缓议题](../../foundation/a2-teloa-node/overview.md#已明确暂缓node-d10)

一次执行里，Agent 经历了哪些步骤、调用了哪些工具、收到什么结果，优先复用 **DSH 的执行轨迹**。每轮上下文由哪些内容组成、消耗多少 token、何时发生压缩，优先复用社区插件 **`dsh-context`**。插件的费用估算可用于看会话，工作空间的用量和费用仍按 B6 核算。[B6 用量与费用](../b6-models/usage-accounting.md)

平台将执行编号关联到 Teloa Node、执行环境与 DSH 原生会话号。工作台按任务或对话的可见范围展示进度、工具与审批摘要。查询引擎轨迹和上下文详情时，仍按对应执行的授权范围核对。Node 离线时可读平台已同步的内容，节点上尚未回传的细节待重连后核实。[B0 领域契约](../b0-domain-contract.md)

旧工作台在以下基线固定 DSH `0.2.1-rc.2` 并默认装配 `dsh-context@0.65.0`，当时的前端通过会话页签、右栏或 `/context` 展示上下文。重构后保留观察能力，完整插件面板怎样接入独立工作台留待后续讨论。[DSH 版本基线](../../../../config/dsh-baseline.json) · 插件依赖 `37f13123:packages/bundle/package.json` · 默认装配 `37f13123:packages/bundle/cordis.patch.yml` · [第三方组件说明](../../../../THIRD_PARTY_NOTICES.md#bundled-context-inspection-plugin)

## 查看私人助手的 Shell 调用

本人从私人助手原对话展开一条 Shell 调用时，平台按登录身份、原消息、执行环境和调用编号向原配对 Node 临时读取输入和输出。关闭后再次打开须重新读取。平台不把正文写入数据库、文件、日志、诊断包、共享事件流或浏览器持久缓存。历史对话仍可离线显示调用状态。原 Node 离线时提示重连，原始记录无法核实时提示不可读取。切换到其他在线 Node 不会改变读取目标。

私人助手的文件读取、写入和编辑沿用同一读权和留存规则。工具行显示当时的文本输入和结果，翻页时继续核对原调用；文件当前版本由文件浏览提供。
