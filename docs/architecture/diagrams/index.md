# Teloa 架构图与时序图

[软件架构总览](../../architecture-design.md) · [四份开工设计](../../architecture-design.md#开工前的四份设计) · [实施条件](../implementation-conditions.md)

## 整体架构

这张图展示社区版的目标架构。个人助手对话、员工任务和团队的持续计划需要 Agent 工作时，共用平台的执行入口。这类执行绑定实际主体、Teloa Node 和工作环境。

```mermaid
flowchart TB
    accTitle: Teloa 社区版整体架构
    accDescr: 平台可信侧直接调用模型做辅助文本处理。助手和各团队的 Agent 分别在归属独立的环境中通过 DSH 调用模型。可信 Worker 和 Temporal 负责后台流程。
    Web["React 网页工作台"] <-->|"HTTP / SSE<br/>终端独立 WebSocket"| Biz
    Ext["外部系统与 SDK"] <-->|"提交与查询"| Biz
    subgraph Teloa["Teloa 平台可信侧"]
        Biz["平台后端 · 上游 Cordis<br/>团队、对话、任务、授权与验收"]
        Job["编排 Worker"]
        Temp["Temporal<br/>在途流程进度，关闭后限期保留历史"]
        Store[("PostgreSQL 业务库<br/>内容文件独立保存")]
        Access["执行接口与 Node 接入"]
        Aux["平台辅助模型客户端<br/>标题、建议、记忆提炼、简报"]
        Biz --> Aux
        Biz --> Store
        Biz ---|"需编排的后台执行"| Job
        Job <--> Temp
        Job -->|"Activity 派发"| Access
        Biz -->|"直接派发"| Access
    end
    Access <-->|"控制 · WSS + JSON<br/>可显式选 WS"| Node
    Node -->|"固定内容 · HTTP 分块"| Access
    Access <-->|"终端专属连接"| Node
    subgraph Env["一次 Agent 执行的目标 · 助手选定的个人环境或所属团队容器"]
        Node["Teloa Node<br/>DSH 适配器 → Agent"]
        Local[("原生会话与工作文件")]
        Node --> Local
        Node --> Tools["获准的文件与工具操作"]
    end
    Node -->|"Agent 模型请求"| Model["所选模型服务"]
    Aux -->|"辅助文本请求"| Model
```

- 平台后端通过上游 `cordis` 装配功能模块。Node 使用 DSH 配套的 Cordis，在节点侧适配引擎升级。两端在通道上交换 Teloa 定义的消息。[平台宿主与升级边界](../foundation/a1-platform-host.md)
- 助手和员工通过各自的环境运行 Agent。平台辅助客户端只处理获准的文本，使用平台可达的模型和托管凭据。图中的模型服务可以按用途分别配置，用量由平台统一记账。[环境分配](../foundation/a2-teloa-node/default-environments.md) · [辅助调用](../core/b6-models/platform-auxiliary-calls.md)
- 浏览器通过平台访问业务。平台先保存确定的消息，再推送可见更新。Node 离线时，平台已同步的历史仍可查。
- 平台为业务团队提供数据接入、记录和看板，团队包定义来源、规则与视图。已绑定的业务应用可由平台可信连接代调用，内网或本机来源可经获准的 Node 读取。外部调用方按自己的授权提交工作、查状态和取结果。[C8 业务数据](../modules/c8-business-data.md) · [D5 对外接口](../entrypoints/d5-api-and-sdk.md)
- 本机 pnpm 直接启动平台和助手 Node，各团队分别用容器。Compose 把助手也放入私有容器，需要使用真实电脑时配对原生 Node。终端和文件面板在所选环境的项目工作区打开。双向箭头表示消息可往返，连接发起方按部署可达性选择。[部署拓扑](../foundation/a2-deployment-topology.md#目标运行拓扑) · [Node 内部与工具](../foundation/a2-teloa-node/overview.md#架构图)
- 业务数据库和 Temporal 持久化、可见性数据库默认在同一个 PostgreSQL 实例中，分库、分账号。平台长期保管托管凭据，业务数据只留引用。工作文件经授权提交后才能成为正式成果。Hindsight 是按需启用的记忆增强。[存储归属](../foundation/a3-data-and-storage.md) · [凭据来源](../foundation/a2-teloa-node/access-and-credentials.md#凭据来源与使用node-d06) · [可选记忆](../core/b4-context/optional-hindsight.md)

## 按问题找图

私聊标题的[平台辅助调用时序](../core/b6-models/platform-auxiliary-calls.md#怎么记账失败后怎么办)展示从授权读取消息、请求模型到记账和写回原对话的过程。

[从终端打开侧聊](conversation.md#从终端打开侧聊)展示选目录、读取实时数据、重开侧聊及主动带回选段的路径。

| 想看什么                                       | 图与对应场景                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 平台模块怎样协作，升级 DSH 会动到哪里？        | [Cordis 模块依赖图](../foundation/a1-platform-host.md#平台模块怎样协作)用任务派发说明服务注入和 Node 协议的边界。 |
| 哪些东西属于同一个团队或任务？                 | [领域关系图](../core/b0-domain-contract.md)联系团队、对话、任务、执行、原生会话和成果版本。                       |
| 平台怎样连到我的电脑或工作容器？掉线后怎么办？ | [Node 配对、派发与重连](node-recovery.md)列出身份核对、指令回执、缺段补发和外部结果待核对分支。                   |
| Node 上的报告和截图什么时候能打开？            | [Node 文件交付](node-file-transfer.md)画出分块、核对摘要、拿到文件引用和正式提交的顺序。                          |
| 发一条消息，文字从哪里来？多个页面如何同步？   | [网页对话](conversation.md)画出回复如何回到浏览器，以及标签页怎样共享 SSE、在关闭或断线后接续。                   |
| 后台任务由谁推进，什么时候算完成？             | [任务执行与状态](task-execution.md)包含 Temporal 时序图和任务状态图。                                             |
| 工具什么时候可以执行，谁来批准？               | [工具授权与审批](tool-approval.md)区分已有权限、一次批准与实际调用结果。                                          |
| 员工怎样把工作交给另一个团队？                 | [跨团队交接](team-handoff.md)展示共享证据、成果回流和指定版本的验收。                                             |
| 业务包怎样变成一个可用的团队？                 | [业务团队包准备](team-package.md)展示目录和本地文件两个入口、离线示例、依赖及启用。                               |
| 首个安全运营团队如何跑通闭环？                 | [安全运营时序](../../teams/security-operations/workflow.md)展示告警回查与派活、调查单回执、报告验收与看板。       |

具体扩展与设备边界另见[扩展隔离图](../foundation/a5-extension-isolation.md)和[远端设备接入图](../foundation/a5-remote-device-research.md#已确认的参考方向与后续评估)。
