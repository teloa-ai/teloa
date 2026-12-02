# A1 平台 Cordis 宿主与 Node 引擎边界

[A1 执行引擎](a1-execution-engine.md) · [A6 工程规范](a6-project-structure-and-ai-development.md#六项工程规范) · [A7 版本组合](a7-version-combinations.md#节点接入兼容补充node-d09) · [整体架构图](../diagrams/index.md#整体架构)

**设计已定（A1-D08，2026-11-20）。** 平台后端独立运行上游 `cordis`。DSH Agent 只在 Teloa Node 一侧运行，DSH 适配器处理引擎接口及其配套的 `@deepseek-ai/cordis`。两端各自锁定依赖，通过 Teloa 协议协作。[确认记录](../../../openspec/changes/archive/2026-11-20-clarify-platform-cordis-host/design.md#决策记录) · [Cordis 上游](https://github.com/cordiverse/cordis) · [平台依赖](../../../packages/teloa/platform/package.json) · [Node 的 DSH 适配器依赖](../../../packages/teloa/node-dsh-adapter/package.json)

## 平台模块怎样协作

每个后端功能模块都有 Cordis 插件入口。入口声明需要哪些服务、注册本模块提供的公开服务，并将监听器、定时器和连接交给模块生命周期管理。启动入口选择模块组合。调用方通过注入取得公开服务，模块内的业务规则和数据类型可用普通 TypeScript 编写、独立测试。

```mermaid
flowchart LR
    accTitle: 任务模块依赖的服务与 Node 引擎边界
    accDescr: 任务模块通过 Cordis 注入授权和执行服务。平台执行服务经 Teloa 协议联系 Node，节点内的适配器调用 DSH Agent。
    subgraph Platform["平台后端 · 上游 cordis"]
        Task["任务模块"] -->|"注入"| Auth["授权服务"]
        Task -->|"注入"| Exec["执行服务"]
    end
    subgraph Node["Teloa Node"]
        Gateway["节点接入"] --> Adapter["DSH 适配器"] --> Agent["DSH Agent<br/>配套 Cordis"]
    end
    Exec <-->|"Teloa 协议"| Gateway
```

例如，任务模块依赖授权服务和执行服务。派发任务时，它先调用授权服务核对主体与目标，再调用执行服务。执行服务通过 Node 协议派发。这样可以在测试中换掉执行服务，任务模块也无需导入节点适配器。模块之间的进程内通知可用 Cordis 事件，业务事实由所属模块持久化，需恢复的后台流程按 [B3](../core/b3-execution-runtime.md) 交给 Temporal。

平台后端及其运行依赖、共享契约和 React 主工作台均独立于 DSH。平台的辅助模型客户端也使用独立的 Cordis 服务，按限定用途直接请求模型。工作台通过平台 HTTP/SSE 读取业务状态。平台与 Node 的消息使用 Teloa 定义的编号、操作、能力及事件，Cordis 上下文与服务实例只在各自进程内使用。DSH 的原生会话、事件及插件 API 由 Node 侧解释。[执行接口](a1-execution-contract.md) · [Node 协议](a2-teloa-node/node-protocol.md) · [工作台接口](../entrypoints/d1-workbench-architecture.md)

## 扩展装在哪里

符合平台级信任要求、面向 Teloa 公开服务编写的扩展，由平台的 Cordis 宿主装配。依赖 DSH 插件 API 的扩展由 Teloa Node 管理，在对应执行或隔离环境内安装、加载和清理。DSH 创造模式沿用这条路径。用户或 AI 安装扩展时，平台核对归属、授权与状态。第三方 DSH 前端扩展的跨端接入仍按 NODE-D10 后续讨论。[A1 扩展兼容](a1-extension-compatibility.md) · [A5 扩展隔离](a5-extension-isolation.md)

## 如何验收一次 DSH 升级

| 验证场景         | 通过条件                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 平台单独启动     | 在未安装 DSH、没有在线 Node 的平台环境中可以登录、打开工作台、查看团队及已同步对话。需要 Node 的执行显示实际可用状态。                                                     |
| 独立装配平台模块 | 使用替代服务装配消费方并验证业务行为。停用或重装模块后，监听、定时器与连接按生命周期释放。                                                                                 |
| 只更换 Node      | 固定同一份平台和工作台产物，分别与升级前后的 Node 验证握手、执行事件、审批与撤权、取消、原生会话接续和可见历史。升级所需修改落在 Node 侧，发布记录保留两次测试的精确组合。 |

例如，DSH 改了流式回复的事件格式，由 DSH 适配器转换成原有 Teloa 消息，已部署的平台继续处理。若适配后仍无法兑现已有能力，按 [NODE-D09](a2-teloa-node/execution-and-data.md#版本与接入兼容node-d09) 报告不兼容并停止派发相关工作。只有 Teloa 决定新增或改变公开能力时，才另行确认协议的演进和兼容范围。

固定平台对照两版实际 DSH 的组合及实测范围，见[升级验收记录](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/dsh-engine-upgrade.md)。
