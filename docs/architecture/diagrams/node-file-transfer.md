# Node 怎样把报告和证据交给平台

[架构图导航](index.md) · [文件传输契约](../foundation/a2-teloa-node/file-transfer.md) · [配对与重连](node-recovery.md) · [任务执行与验收](task-execution.md)

一份报告可能已经在 Node 上生成，但尚未传完，或传完后还在等承办方提交。平台分别记录文件传输进度和业务提交结果。

```mermaid
sequenceDiagram
    accTitle: 单次执行授权、分块传输和正式提交一份报告
    participant N as Teloa Node
    participant P as 平台 Node 接入
    participant F as 平台文件存储
    participant B as 平台业务服务
    N->>P: WS fileOffer，申报执行、输出号、长度和 SHA-256
    P->>P: 检查当前授权、归属、用途和额度
    P-->>N: WS fileGrant，返回文件号、已收块、方向和期限
    alt Node 可访问平台
        N->>P: HTTP 查询该上传已收的范围
        loop 缺少的块
            N->>P: HTTP PUT 块字节及摘要
            P->>F: 校验该块并持久暂存
            P-->>N: 已收该块
        end
        N->>P: HTTP 请求确认整份文件
    else 只有平台可访问 Node
        loop 平台尚缺的块
            N->>P: 控制消息，登记本次缺块的临时票据
            P->>N: 签名 HTTP GET，读取该票据绑定的输出块
            N-->>P: 固定版本的字节及摘要
            P->>F: 同样校验并暂存
            P-->>N: 控制消息，返回该块的回执
        end
        N->>P: 控制消息，请求确认整份文件
    end
    P->>P: 复核授权、字节范围、总长度与整文件 SHA-256
    alt 已收齐且校验通过
        P->>F: 持久保存这版内容
        P-->>N: 返回可查回的同一 fileRef
        N-->>P: WS 结果事件引用 fileRef
        N->>B: 承办方按业务权限提交成果及证据引用
        B->>B: 关联正式版本，按任务规则进入验收
    else 仍有缺块或校验失败
        P-->>N: 报告传输状态，暂不签发文件引用
    end
```

上传完成的回执丢失时，先按原上传号查结果。业务提交的回执丢失时，按原提交标识核对成果版本。两处均可恢复，调查任务沿用原执行号。[B3 接续规则](../core/b3-execution/recovery-and-retries.md)
