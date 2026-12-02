# 从私人助手对话交办和验收报告

2026-11-24，验证[私人助手交办契约](../specs/versioned-work-delivery/spec.md#requirement-本人可以把有验收标准的工作交给-teloa-助手)。测试在临时 PostgreSQL、Temporal、已配对的 Teloa Node 和新工作台上运行。

| 核对事项            | 实际结果                                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 从私人消息交办      | Firefox 的「新建任务」显示当时的团队、环境与目录。本人改写目标并填写验收标准后取得任务号。切换主聊环境再重送原确认得到同一任务，改变已用确认号的内容返回 409。                         |
| 团队归档与已接工作  | 库存团队归档后，新的交办返回 `team_archived`。已受理的任务继续使用原私人 Node、原项目目录与工作空间模型；另一私人 Node 保持在线。执行输入只含确认的简报。                              |
| 提交和验收分开      | 提交版本的作者记录为 Teloa 助手。成员通过自己的身份读取该私人交办的报告得到 404。本人在 Firefox 核对第一版、填写意见并点「验收通过」，业务库保留本人的决定。原私人对话仍只有两条消息。 |
| 未选团队，Node 离线 | 在线旧 Node 缺少报告能力时，新交办返回升级提示。断开后从同一消息并发交办两次，通用团队只得到一项任务。原 Node 恢复后，以固定版 DSH 通过本机 OpenAI 兼容测试端点提交报告。              |
| 助手越过验收步骤    | 让合成模型直接返回验收决定，任务进入阻塞。对应任务没有任何报告版本，先前提交的另一项报告保持待验收。                                                                                   |

首个用例以合成驱动观察 Node 实际收到的目录、模型和简报。第二个用例运行固定版 DSH，模型响应来自临时测试服务。这次验证覆盖首次交办与交稿，退回时是否开放重选环境仍等用户决定。[端到端用例](../../../../../tests/community/assistant-report.test.mjs) · [使用说明](../../../../../docs/teams/conversation-environments.md#从一条消息交办任务)

`pnpm build:community-native` 和 `pnpm --filter @teloa/workbench typecheck` 通过。以下命令覆盖私人交办、员工交办、团队工作、归档、跨团队复核、自动发布和群侧聊等相邻入口，22 项全部通过。

```sh
node --test --test-concurrency=2 tests/community/{assistant-report,dialogue-assignments,employee-dialogues,team-work,team-archive,final-report-review,project-publication-rules,group-side-chat,work-quotas,conversation-environments,work-home,team-handoffs}.test.mjs
```

`pnpm check:quality` 和 `openspec validate --all --strict` 通过，本次涉及的文档共核对 232 处相对链接和锚点。
