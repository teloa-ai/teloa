# C01、W05 和 W08 的对话与任务执行

原工作台用 DSH 的任务会话标识显示任务标题和目标。新工作台从任务详情读取本轮执行。对话交办保存来源消息；外部系统派活后的各轮按工作号和任务号定位。页面职责以[产品第 2.5 节](../../../../docs/product/concepts/teams-and-work.md#25-对话)为准。[原界面清单](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/conversations.md)

| 核对入口       | 验收要求                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 员工对话与交办 | 原消息、任务卡与来源链接保留。内部执行号对应的任务记录从「执行过程」查看。用内部记录编号打开普通聊天接口应返回 404。[交办用例](../../../../tests/community/dialogue-assignments.test.mjs) |
| 工作台通知     | 同时订阅原对话与任务内部记录，只得到原对话的快照。曾包含内部记录的旧订阅重连时必须重新订阅。后台任务进展通过工作变更通知刷新任务详情。                                                    |
| 平台辅助模型   | 开启标题和下一步建议后，只有工作对话消息进入相应队列。办理任务所用模型的实际调用可从该次执行分页查看。[按执行查用量](../../../../tests/community/employee-material-execution.test.mjs)    |
| API 工作       | 桌面与窄屏从原面板进入本轮的「执行过程」，可刷新、返回并对同一工作提交后续要求。[浏览器用例](../../../../tests/community/external-employee-browser.test.mjs)                              |

## 2026-11-26 联验

- 平台和工作台的九个相关测试文件通过 16 项。员工单聊可以选择项目目录，独立交办仍使用团队的任务环境。任务的普通聊天、审批、终端、侧聊和记忆入口按来源校验。任务详情可以查询当次执行的模型调用、用量和后续页。[对话与任务接口](../../../../tests/community/dialogue-assignments.test.mjs) · [工作目录](../../../../tests/community/employee-working-directory.test.mjs)
- 使用 Temporal 触发每日整理。本人选中的对话包含一次有独立执行记录的业务操作时，可纳入整理的普通消息仍能生成记忆；业务操作正文没有进入模型请求。模型返回前若撤回授权，平台拒绝发布结果。[每日整理](../../../../tests/community/daily-memory-schedule.test.mjs)
- Firefox 在桌面和 390 像素宽的视口从原 API 工作打开本轮「执行过程」，验证空记录、刷新和返回。另用有真实执行的助手报告核对模型调用入口。后续轮次的确认回执丢失后，页面重用同一请求编号，两次提交只产生一轮新工作。[原 API 工作](../../../../tests/community/external-employee-browser.test.mjs) · [助手报告](../../../../tests/community/assistant-report.test.mjs)
- 此轮联合测试首次运行有三项失败。一项在浏览器收到断线前刷新，使夹具没有稳定触发丢回执；已改为等待具体请求失败并核对恢复回执。另两项在同时构建容器镜像时超时。三份浏览器测试单独复跑 4/4 通过，包括六标签页交接共享事件流和终端输出暂停时批准工作。保留原超时和验收条件。
- `pnpm test:team-environments` 在重新构建的 Compose 镜像上通过。助手和两个团队终端的系统用户编号分别为 1000、0、0，团队内文件可共享，跨团队可见文件为零。撤销配对后，旧登记被拒绝。[容器验收](../../../../tests/community/team-containers.mjs)

任务进行中是否提供单次改目录、把侧聊原文直接补充给正在办理的任务，仍待本人确认。

## 对话页头与辅助模型用量

基线 `61192a3b` 的 `TaskRunConversationTitle` 在普通对话显示当前话题，任务会话使用实际任务标题。独立工作台使用原「本次话题」位置，和目录共用当前对话的标题。项目员工对话保留项目名，原 API 工作继续从任务详情定位本轮执行。[原组件登记](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/conversations.md) · [目录读取](../../../../packages/teloa/workbench/src/client/conversation/directory/ConversationDirectory.tsx)

2026-11-26，四个测试文件联验通过 8 项。两个独立登录的 Firefox 窗口分别从桌面改名、从窄屏核对同一对话。页头先显示首条消息生成的标题，改名、重新加载后显示本人确认的名称。切换到新对话时，即使平台延迟返回，原话题也会先从页头清除。每日简报的测试模型接收端只收到一次汇总和一次已验收报告的记忆提炼，账本对应同一任务和计划。[标题与归档](../../../../tests/community/conversation-management.test.mjs) · [模型接收端与账本](../../../../tests/community/auxiliary-evidence.test.mjs)
