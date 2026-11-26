# 私人对话每日整理

2026-11-26，在独立 PostgreSQL 和 Temporal 中启动实际发布的 Worker。在工作台设置的 UTC 时刻到达后，Temporal 启动了 `dailyPrivateMemory`。流程历史保存工作空间号、设置修订和预定时间，模型请求及来源记录保存在平台。[运行用例](../../../../tests/community/daily-memory-schedule.test.mjs) · [本次真实历史](../../../../tests/community/background/fixtures/private-memory-schedule-history.json)

| 操作                                  | 实际结果                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| 选择两段私人对话，第三段留在范围外    | 本地合成模型只收到前两段中授权生效后写入的消息。保留的记忆能查回原消息编号。 |
| 模型收到请求后移出其中一段            | 平台按两次实际请求分别记账。只有仍获授权的那一段写入「关于你」。             |
| 同一天重复收到触发                    | 业务库只有一次到点记录，已有消息没有二次提炼。                               |
| 工作排队后关闭、再启用同一段对话      | 旧工作因原授权失效而结束，模型请求数为零。                                   |
| 把本人总 Token 额度设为零，再恢复额度 | 同一次提炼先等待，模型请求数为零。额度恢复后原请求完成，用量记录一次。       |
| 后台办理完成后关闭整理                | 实际 Worker 将 Temporal 排期设为暂停，已产生的提炼和当时的来源仍能核对。     |

执行 `pnpm build:community-native`、工作台类型检查，以及原有辅助调用、记忆日历、工作额度、设置和 Workflow 重放六个测试文件。13/13 通过，跳过与取消均为零，耗时 81.8 秒。新流程和原四类流程均使用真实历史重放。回放样本只含合成标识。[重放检查](../../../../packages/teloa/worker/tests/history-replay.test.mjs) · [桌面和窄屏选择范围](../../migrate-workbench-interface/evidence/memory-extraction-history.md#本人选择每日整理的范围)

另一次从 Temporal 自身的 Schedule 描述读回暂停状态，并通过平台接口核对先前已保存的记忆仍可读，1/1 通过，耗时 56.9 秒。

本次覆盖选择生效后产生的消息。首次选择前的旧消息是否也要自动补做，仍待本人确认。[每日整理的授权](../../../../docs/architecture/core/b4-context/memory-sources.md#按日整理本人的私人对话)
