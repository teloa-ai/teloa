# B5 调度、重叠与错过时点（B5-D02）

[B5 总览](../b5-events-scheduling-and-notifications.md) · [B3 暂停与恢复](../b3-execution/pause-and-resume.md) · [历史回查](data-backfill.md)

定时持续计划沿用 Temporal Schedule，每次有效触发创建独立执行。按用户时区排期。夏令时重复出现的同一当地时刻只触发一次，跳过的时刻按错过规则处理。修改时区只影响未来安排。[B3 编排](../b3-execution/temporal-orchestration.md)

同一持续计划默认一次只跑一轮。上一次检查未完时，把多次到点的同类检查合为最多一轮待查。平台恢复后，错过的简报合成最新一期，已过时的对外动作跳过并记录原因。简报可以告诉用户错过了哪些工作。

用户主动暂停后台工作后，由用户明确恢复，重启或重连都保留暂停状态。若平台在线而指定 Node 离线，尚未派发的工作按 B3 有界排队，在途工作等原 Node 恢复后核对。
