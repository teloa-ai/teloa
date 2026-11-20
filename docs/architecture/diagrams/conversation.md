# 网页对话与可见历史

[架构图导航](index.md) · [工作台接口](../entrypoints/d1-workbench-architecture.md) · [工作台事件流](../entrypoints/d1-workbench-events.md) · [执行事件](../foundation/a1-execution-contract.md) · [Node 序号与回执](../foundation/a2-teloa-node/node-protocol.md)

个人助手和员工对话都从平台进入。平台按实际执行者绑定助手私有环境或所属团队环境。下图展示生成回复的一次 Agent 执行，任务和 Temporal Workflow 均可省略。生成对话标题另走[平台辅助调用时序](../core/b6-models/platform-auxiliary-calls.md#怎么记账失败后怎么办)。

```mermaid
sequenceDiagram
    accTitle: 从网页发送消息到读回可见回复
    participant B as 网页工作台
    participant P as Teloa 平台
    participant N as Teloa Node
    participant D as 本节点的 DSH
    Note over B,P: 当前对话已加入共享的工作台 SSE
    B->>P: HTTP 提交消息和客户端请求标识
    P->>P: 认证并校验对话与目标，保存用户消息及执行关联
    P-->>B: 稳定消息号和执行号
    P->>N: 向绑定环境派发这次执行
    N->>D: 经 harness-dsh 运行原生会话
    loop 产生新的文字片段
        D-->>N: 输出文字片段
        N-->>P: 临时 messageDelta
        P-->>B: SSE 推送可见的临时文字
    end
    D-->>N: 确认完整消息
    N-->>P: 持久事件 messageCommitted
    P->>P: 去重并保存用户可见的消息
    P-->>B: SSE 推送同一条消息的已确认内容
```

网页重试提交时沿用原请求标识，按消息号合并更新。平台与 Node 按单次执行的事件序号补发。仅 Node 离线时，用户仍可向在线平台查询、搜索已同步的历史，并看到待核对状态。尚未上传的文字、原生会话和 Node 本地文件要等原节点恢复。撤权或删除后，历史、订阅、补读及附件都按当前权限检查。

## 多个标签页怎样共用连接

```mermaid
sequenceDiagram
    accTitle: 两个标签页共用工作台事件流并在持有者关闭后接手
    participant T as 第二个标签页
    participant H as 持有连接的标签页
    participant P as Teloa 平台
    T->>H: BroadcastChannel 登记要看的对话
    H->>P: HTTP 登记合并后的对话和「需要你」
    P-->>H: 获准主题的快照、订阅标识和起始游标
    H-->>T: 转发订阅就绪及所关注的状态
    H->>P: GET /workbench/events，从该游标接续
    P-->>H: SSE 对话更新或「需要你」清单有变化
    H-->>T: BroadcastChannel 转发更新
    opt 待办有变化
        T->>P: HTTP 刷新已授权清单和数量
    end
    alt 原持有页的网络中断
        H->>P: 按 Last-Event-ID 重连，平台复核权限
        P-->>H: 补发持久更新，游标失效则要求重取快照
    else 原持有页关闭或长期无响应
        T->>T: 接手并汇总仍在查看的主题
        T->>P: HTTP 取新快照及游标，接续一条 SSE
    end
```

图中两页属于同一登录和工作空间。不同设备独立连接平台。共享不可用时，前台页用短 HTTP 请求刷新已确认的状态。[D1 共享与恢复](../entrypoints/d1-workbench-events.md)
