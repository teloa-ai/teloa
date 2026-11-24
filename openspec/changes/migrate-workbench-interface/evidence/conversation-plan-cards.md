# 从对话打开已采用的持续计划

本人从私人助手的回复起草团队资源，在预览中选定持续计划并确认采用后，原消息出现计划卡。卡片打开接收团队的正式实例。只采纳同包里的任务模板时，该包里已有的持续计划仍留在原处。反复确认同一采用请求或再次选取同一实例，原消息只展示一张卡。[从助手回复制作资源](../../../../docs/teams/resource-drafts.md) · [采用时登记来源](../../../../packages/teloa/platform/src/domains/resource-drafts/preview.ts)

对话标题上的时钟只列这段对话关联的持续计划。一项时直接打开详情，多项时用团队名称区分同名持续计划。团队归档后原消息保留卡片，停止展示下次运行时间。接收方仍在接活的持续计划可从标题时钟打开。定时执行的时间由平台向 Temporal 核对，卡片和详情使用同一读取方式。[平台查询](../../../../packages/teloa/platform/src/domains/work-directory/conversation-plans.ts) · [消息卡与时钟](../../../../packages/teloa/workbench/src/client/conversation/ConversationPlanCard.tsx)

## 画面与操作核对

| 核对项                   | 实测                                                                                                                                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一份暂停的持续计划     | 原组件和新组件均以 500 像素宽度、相同主题与数据渲染，按钮宽度均为 498 像素。两张 PNG 的 SHA-256 一致。[原组件截图](skeleton-screens/original-comparison-plan.png) · [新组件截图](skeleton-screens/current-comparison-plan.png)                                                  |
| 两支团队采用同名持续计划 | 第一支复用已登记的实例，第二支从选定资源创建自己的实例。关闭私人 Node，刷新原对话，从菜单或消息分别打开对应团队和计划号。按 Escape 收起菜单后焦点回到时钟。[实际工作台菜单](skeleton-screens/current-conversation-plan-menu.png)                                                |
| 正式启用与归档           | 为第一支团队明确设置东京时区，工作台显示每天 09:30 及平台核对过的下一次时间。归档后卡片显示停止接活，时钟仍可打开第二支团队的持续计划。                                                                                                                                         |
| 旧版准备记录             | 在隔离测试库内回到缺少来源关联的数据库结构，再执行前向升级。整包新建或准备记录中能证实为直接选择的新实例可重建关联。旧版部分采用时，已复用实例的逐项选择没有记录，这部分历史保持空缺。[迁移依据](../../../../packages/teloa/platform/src/domains/storage/conversation-plans.ts) |

2026-11-24 运行 `node --test --test-concurrency=1` 联验 `conversation-plans`、`conversation-overview`、`resource-drafts` 和 `plan-schedule-summary`。4 个文件共 6 项通过。新增用例也验证了未登录、越权视角、无权读取的对话、分页及错误游标；修改未设置时区的显示后重新通过。 [浏览器、数据库与 Temporal 验收](../../../../tests/community/conversation-plans.test.mjs)
