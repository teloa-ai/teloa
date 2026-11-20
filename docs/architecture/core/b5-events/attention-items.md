# B5 跨设备的「需要你」（B5-D03）

[B5 总览](../b5-events-scheduling-and-notifications.md) · [工作台契约](../../entrypoints/d1-workbench-architecture.md) · [通知与简报](notifications-and-briefings.md)

审批、验收等来源向平台报告还需要用户做什么。平台按当前可见范围汇总一份清单，每项都能回到相应的审批、任务或其他来源。沿用四类事项，即要你批准、要你验收或确认、要你补上或安排、出了问题。

用户打开或处理事项时，在原业务入口再次检查权限和状态。来源已办结或自行恢复后，平台更新清单和数量。各端通过 HTTP 读取这份清单。网页通过与对话共用的工作台 SSE 获知变化，再向平台刷新，漏收或重连也可这样补齐。例如用户在手机上批准，电脑上打开的几个标签页都会更新待批数。[D1 工作台事件流](../../entrypoints/d1-workbench-events.md)
