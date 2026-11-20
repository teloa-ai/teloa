# 网页对话与可见历史

[架构图导航](index.md) · [工作台接口](../entrypoints/d1-workbench-architecture.md) · [执行事件](../foundation/a1-execution-contract.md) · [Node 序号与回执](../foundation/a2-teloa-node/node-protocol.md)

个人助手和员工对话都从平台进入。平台按实际执行者绑定助手私有环境或所属团队环境。下图展示生成回复的一次 Agent 执行，任务和 Temporal Workflow 均可省略。生成对话标题另走[平台辅助调用时序](../core/b6-models/platform-auxiliary-calls.md#怎么记账失败后怎么办)。

```mermaid
sequenceDiagram
    accTitle: 从网页发送消息到读回可见回复
    participant B as 网页工作台
    participant P as Teloa 平台
    participant N as Teloa Node
    participant D as 本节点的 DSH
    B->>P: HTTP 订阅对话事件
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
    P->>P: 去重并保存可见消息与对话游标
    P-->>B: SSE 推送同一条消息的已确认内容
    opt 网页断线后重连
        B->>P: 携 Last-Event-ID 续读
        P->>P: 按当前身份重新检查可见范围
        alt 对话游标仍有效
            P-->>B: 补发已保存的可见更新
        else 游标过期
            B->>P: HTTP 重取有权查看的历史
            P-->>B: 同一读取位置的快照与新游标
        end
    end
```

网页重试提交时沿用原请求标识，按消息号合并更新。浏览器按**平台对话游标**续读，平台与 Node 按**单次执行的事件序号**补发，两者服务于不同的连接。

仅 Node 离线时，用户仍可向在线平台查询、搜索已同步的历史，并看到待核对状态。尚未上传的文字、原生会话和 Node 本地文件要等原节点恢复。撤权或删除后，历史、订阅、补读及附件都按当前权限检查。
