# 工具授权、一次审批与调用结果

[架构图导航](index.md) · [B2 工具授权](../core/b2-authorization/tool-approval.md) · [批准与撤销](../core/b2-authorization/approval-lifecycle.md) · [节点凭据](../foundation/a2-teloa-node/access-and-credentials.md)

以员工调用**由平台可信连接代办**的业务工具为例。权限决定这位员工能否使用工具及目标资源；需要审批时，一次批准只覆盖本次动作、参数、目标、账号和执行环境。

```mermaid
sequenceDiagram
    accTitle: 平台托管凭据的工具调用
    participant N as 员工所在 Node
    participant P as Teloa 平台
    actor A as 审批人
    participant X as 外部应用
    N->>P: 提交执行号、实际调用、关键参数和目标
    P->>P: 从可信上下文核验主体、工具与资源权限
    alt 缺少授权
        P-->>N: 阻止调用，提示请求授权
    else 已有授权
        opt 本次动作须批准
            P-->>N: 保持等待，关联实际调用
            P->>A: 展示待批准的账号、目标和参数
            A-->>P: 作出批准或拒绝决定
            P->>P: 记录审批人、决定及适用范围
        end
        alt 可直接执行或已有有效批准，且当前授权有效
            P->>X: 用该主体获准的账号调用
            X-->>P: 返回外部结果或可核对的回执
            P-->>N: 返回本次调用的结果
        else 缺少有效批准、已撤权或关键参数改变
            P-->>N: 停止本次调用，说明原因
        end
    end
```

审批人按规则可以是用户，或另获委托的 Teloa 助手。用户亲批的动作只能交给本人，助手也不能代批自己发起的调用。批准只给执行资格；回执才能说明外部动作的实际结果。[助手代批边界](../core/b2-authorization/delegated-approval.md)

当工具实际运行在 Node，平台保存批准并向 Node 发送与调用绑定的决定，Node 在产生副作用前复核。Shell 同样按工具授权，环境自管凭据由指定环境提供。已发出动作的回执若丢失，先查原目标；仍无法证实就保留「待核对」。[Node 重连](node-recovery.md#断线后从哪里接续)
