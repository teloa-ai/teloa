# 后台任务的执行与验收

[架构图导航](index.md) · [B0 编号与状态](../core/b0-domain-contract.md) · [Temporal 编排](../core/b3-execution/temporal-orchestration.md) · [C5 任务验收](../modules/c5-tasks-and-handoffs.md)

## 一次需要后台编排的执行

以需要提交报告的员工任务为例。任务、执行和流程分开编号。一项任务可以经历多次执行。下图的 Worker 在平台可信侧运行，Node 的运行事实先回平台核验。

```mermaid
sequenceDiagram
    accTitle: 后台执行、交付与业务验收
    participant P as 平台业务与执行接口
    participant T as Temporal 服务
    participant W as 编排 Worker
    participant N as Teloa Node
    actor V as 指定验收方
    P->>P: 记录 taskId、executionId、员工、版本和目标环境
    P->>T: 为这次后台执行启动对应 workflowId
    W->>T: 获取流程工作
    T-->>W: 提供本次 Run 的历史，供 Worker 重放
    W->>P: Activity 经执行接口请求派发
    P->>N: 核验授权并发送已登记的开始指令
    N->>P: 按执行授权经 HTTP 分块交付报告和证据
    P-->>N: 核对完整字节后返回文件引用
    N-->>P: 报告实际进度、执行终态和结果引用
    P->>P: 核对事件并登记执行事实
    N->>P: 承办员工经成果提交接口提交版本和证据
    P->>P: 核验提交权限与版本，转为待验收
    P-->>W: 提供已核实的执行记录及业务进展
    W->>T: 回报步骤结果，记录本次 Run 的进度
    P-->>V: 成果已提交，可验收这一版本
    V->>P: 提交验收决定及依据，存入业务库
    alt 通过
        P->>P: 固定该版成果，任务进入已完成
    else 退回
        P->>P: 记录缺项，在同一任务继续修订
    end
```

默认每个需编排的 `executionId` 关联一个稳定的 `workflowId`。Temporal 的 `runId` 可变化。定时持续计划每次触发启动新的执行；某次执行等待批准可留在原流程。工作流保持可重放，查库、派发和有外部效果的调用经 Activity 或适配入口。断线沿用原执行号，用户明确重做才产生新的执行号。[任务与执行](../core/b3-execution/task-executions.md) · [结果不确定时的核对](node-recovery.md#断线后从哪里接续)

审批、外部回执和验收版本从平台业务库查询。Run 关闭后，其在线历史默认保留 30 天供排障。[B3 流程历史保留](../core/b3-execution/history-retention.md)

## 用户看到的任务状态

图中以一项已经开始的工作为主线，列出八种业务状态及常见转换。暂停、恢复和取消还需考虑当时的业务阶段、当前授权和在途动作。[完整状态表](../core/b0-domain-contract.md#谁推进状态)

```mermaid
stateDiagram-v2
    accTitle: 八种任务状态与常见转换
    state "待开始" as Pending
    state "进行中" as Active
    state "等待中" as Waiting
    state "受阻" as Blocked
    state "待验收" as Review
    state "已完成" as Done
    state "已暂停" as Paused
    state "已取消" as Cancelled
    [*] --> Pending
    Pending --> Active: 开始工作
    Active --> Waiting: 等待审批、输入或交接
    Waiting --> Active: 条件满足并复核
    Active --> Blocked: 存在明确障碍
    Blocked --> Active: 障碍消除且可接续
    Active --> Paused: 按暂停意图核实进度
    Paused --> Active: 明确恢复且原阶段可运行
    Active --> Review: 提交成果版本
    Review --> Active: 退回修订
    Review --> Done: 验收通过
    Active --> Cancelled: 平台确认业务终止
```

Node 离线时显示最后进度和「待核对」。工具获批、流程结束或 DSH 返回结果，各自都要经过平台相应的业务判断，才能影响任务状态。
