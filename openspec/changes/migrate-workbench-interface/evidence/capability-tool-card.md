# C03 能力查询的历史结果

基线 `61192a3b` 的 `teloa_capabilities` 会在本人工作会话里显示当次查询结果。消息卡可读到技能、连接工具和观察时间，并能回到该会话或查看该次工具轨迹。组件状态页另行显示环境当前报告的能力。[原消息卡](../../../../packages/client/ui-workbench/src/client/Capabilities.tsx) · [迁入的卡片](../../../../packages/teloa/workbench/src/client/conversation/inspection/CapabilitiesToolCard.tsx) · [组件状态页](component-status.md)

2026-11-26，使用一条合成观察记录在 Firefox 对照原卡和迁入卡。两种视口内的标题字重、列表、查询时刻、按钮和行距逐像素相同。

| 视口宽度  | 原卡片                                                     | 迁入卡片                                                  | 取样大小  |
| --------- | ---------------------------------------------------------- | --------------------------------------------------------- | --------- |
| 1366 像素 | [桌面](skeleton-screens/original-capability-card-1366.png) | [桌面](skeleton-screens/current-capability-card-1366.png) | 440 × 400 |
| 390 像素  | [窄屏](skeleton-screens/original-capability-card-390.png)  | [窄屏](skeleton-screens/current-capability-card-390.png)  | 374 × 400 |

同一用例分别显示查询中、连接清单未提供、清单确认为空和查询失败的状态。失败时可展开对当前读者可见的原因。测试核对了鼠标和键盘打开的目标，将可用目标撤回后，原按钮随之消失。测试期间浏览器对外请求数为零。[浏览器用例](../../../../tests/community/capability-tool-card.test.mjs)

此项登记为「仅迁源码」。与员工姓名标签、手动接续控件联跑，6/6 通过，生产构建和类型检查均通过。接入正式对话须取得属于该会话的结构化观察、确认读者仍可见的条目，以及实际可打开的会话和轨迹。旧宿主直接展开原生工具返回全文的入口，在此只接收平台已确认可显示的说明。[工作台与执行轨迹](../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)
