# B5 业务事件与触发（B5-D01）

[B5 总览](../b5-events-scheduling-and-notifications.md) · [B3 编排](../b3-execution/temporal-orchestration.md) · [补数据与补动作](data-backfill.md)

平台把业务变化与待发事件写入同一 PostgreSQL 事务。已提交的事件允许重复投递，接收方按稳定事件编号识别重复。按条件触发的持续计划订阅相关业务变化或经过验证的外部事件，发起前复核主体、条件与授权。首期复用平台业务库和已选的 Temporal，不另设消息中间件。

每个持续计划按预定时刻或来源事件编号识别同一次触发。例如同一次告警状态变化重复到达，平台找到原来的执行。之后的实际更新可以产生新事件。是否派活按该计划的条件判断，默认从不满足变为满足时派一次，团队也可明确配置每次更新都检查、满足就派。[C7 触发规则](../../modules/c7-plans-and-task-templates.md#何时触发c7-d01)

若外部动作可能已经发生，重试投递时查询原执行和目标系统的结果。仍无法确认时保留「待核对」。[B3 故障恢复与重试](../b3-execution/recovery-and-retries.md)
