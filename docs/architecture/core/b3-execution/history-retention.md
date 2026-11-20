# B3 业务记录与流程历史保留（B3-D08）

## 业务事实以哪里为准

任务与执行的已核实状态、审批决定、操作记录、验收结论和成果版本引用，都以平台业务库（PostgreSQL）为准。比如用户批准创建工单，平台把审批决定（批准人、操作和范围）与待发通知写入同一事务。通知中断时可补发原通知。拿到外部工单号后，平台按原操作编号补记实际结果。查询任务、审批或操作时间线时直接读取这些业务记录。[B2 审批记录](../b2-authorization/approval-records.md) · [B5 业务事件](../b5-events/event-delivery.md) · [B7 操作记录](../b7-observability/operation-records.md)

业务记录按各自的产品规则保留。操作摘要默认一直保留，用户可缩短期限。正式提交的成果和验收依据默认长期保留，文件正文仍由平台内容存储管理。[C11 成果和附件](../../modules/c11-knowledge-memory-and-deliverables.md#成果和附件保留多久c11-d02)

## 30 天从何时起算

社区版初始化 Teloa 的业务命名空间（Namespace）时，显式将 Temporal 保留期设为 **30 天**。这 30 天从单次流程运行（Workflow Run）**关闭时**起算。窗口内可查事件历史排障，到期后由 Temporal 异步清理在线历史。仍在运行、等待定时器或等待审批的 Run 保留重放所需历史，即使等待超过 30 天也适用。[Temporal 保留期](https://docs.temporal.io/temporal-service/temporal-server#retention-period) · [Workflow 重放](https://docs.temporal.io/workflows#how-workflow-replay-works)

## 备份用来恢复什么

备份中的 Temporal 数据只用于让恢复点上仍在途的流程接续。业务库、Temporal 持久化库和可见性库沿用同一恢复点。整实例备份可能包含窗口内已关闭的历史，备份轮转周期由恢复策略单独确定。恢复后先核对业务库、Node 实际状态、授权与外部回执，再决定能否继续。[A3 一致备份](../../foundation/a3-data-and-storage.md#temporal-流程数据补充) · [B3 故障接续](recovery-and-retries.md)

## 实施时怎么验收

- 一次已批准、已建单且已验收的工作，在关闭 Run 的历史清理后，仍能按业务编号查到批准人、工单号和验收版本。重复收到原请求或回执时返回已有结果。
- 一次等待审批超过 30 天的 Run，恢复一致备份后仍能定位原执行，在复核当前授权后接续等待。若业务库显示仍在途却找不到所需流程历史，将该次执行标记为「待核对」，先查 Node 和外部结果。单凭历史缺失不能重跑建单。
