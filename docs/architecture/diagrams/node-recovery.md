# Teloa Node 的配对、派发与重连

[架构图导航](index.md) · [Node 协议](../foundation/a2-teloa-node/node-protocol.md) · [文件分块与恢复](node-file-transfer.md) · [执行接口](../foundation/a1-execution-contract.md) · [恢复与重试](../core/b3-execution/recovery-and-retries.md)

## 首次连接与接单

以下以 Node 主动连接为例。平台能访问目标 Node 时也可主动连接。两个方向均需验证对端。默认传输为 WSS + JSON，显式配置明文 WS 时仍检查配对和授权。WSS 校验失败时报告连接错误。

```mermaid
sequenceDiagram
    accTitle: Node 配对和接单
    actor U as 用户
    participant P as Teloa 平台
    participant N as Teloa Node
    U->>P: 登录并确认配对
    P->>P: 将节点身份绑定到用户、工作空间与 Node
    N->>P: 建立 WebSocket，交换 hello
    P-->>N: 返回平台的身份、协议版本与恢复位置
    Note over P,N: 双方验证对端身份及共同支持的能力
    alt 已撤权、身份不符或版本不兼容
        Note over P,N: 校验失败的一方拒绝接入，本连接无法接单
    else 握手就绪
        P-->>N: ready，通道可接收工作
        P->>P: 检查主体与目标，保存派发意图
        P->>N: command，携带 commandId 和 executionId
        N->>N: 核验平台、目标及授权，持久登记指令
        N-->>P: ack，已接单
        N-->>P: 实际开始后发 started 事件
    end
```

同一绑定平台重发同一指令，Node 返回原回执。同号异参会被拒绝。`ack` 只表示已登记指令，开始和结果分别由执行事件说明。

## 断线后从哪里接续

以下以平台已保存到序号 7、后来收到 9 为例。序号按执行分别计算。Node 的逐字临时输出不占用持久事件序号。

```mermaid
sequenceDiagram
    accTitle: Node 断线后的缺段与结果核对
    participant P as Teloa 平台
    participant N as Teloa Node
    participant X as 原外部系统
    P->>P: 保留原执行号及最后连续位置 7，标记离线
    N->>P: 重连并交换恢复位置
    Note over P,N: 重新认证，复核当前授权
    P->>N: reconcile，查原执行和在途指令
    alt 可补齐持久事件
        N-->>P: 按原 eventId 和 seq 补发缺段
        P->>P: 去重，将事件和处理进度一并持久保存
        P-->>N: received，连续保存至 9
    else 历史已不可补
        N-->>P: snapshot，返回有权读取的已知状态
        P->>P: 保留缺段标记
    end
    opt 外部动作可能已发生
        P->>X: 经获准路径按原目标和关联编号查询
        X-->>P: 返回可核实的结果或查询状态
        alt 外部结果可证实
            P->>P: 关联原结果，按当前授权继续
        else 仍无法查证
            P->>P: 保留待核对，交用户处理
        end
    end
```

平台只确认连续位置。比如 9 先到，8 尚缺时只确认到 7。重连沿用原执行和环境；经核实仍在运行就重新关联。确认尚未执行或步骤可安全重复时，才按当前授权、额度和重试限制处理。
