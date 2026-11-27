# C03 能力查询的历史结果

基线 `61192a3b` 的 `teloa_capabilities` 会在本人工作会话里显示当次查询结果。消息卡可读到技能、连接工具和观察时间，并能回到该会话或查看该次工具轨迹。组件状态页另行显示环境当前报告的能力。原消息卡 `61192a3b:packages/client/ui-workbench/src/client/Capabilities.tsx` · [迁入的卡片](../../../../packages/teloa/workbench/src/client/conversation/inspection/CapabilitiesToolCard.tsx) · [组件状态页](component-status.md)

2026-11-26，使用一条合成观察记录在 Firefox 对照原卡和迁入卡。两种视口内的标题字重、列表、查询时刻、按钮和行距逐像素相同。

| 视口宽度  | 原卡片                                                     | 迁入卡片                                                  | 取样大小  |
| --------- | ---------------------------------------------------------- | --------------------------------------------------------- | --------- |
| 1366 像素 | [桌面](skeleton-screens/original-capability-card-1366.png) | [桌面](skeleton-screens/current-capability-card-1366.png) | 440 × 400 |
| 390 像素  | [窄屏](skeleton-screens/original-capability-card-390.png)  | [窄屏](skeleton-screens/current-capability-card-390.png)  | 374 × 400 |

同一用例分别显示查询中、连接清单未提供、清单确认为空和查询失败的状态。失败时可展开对当前读者可见的原因。测试核对了鼠标和键盘打开的目标，将可用目标撤回后，原按钮随之消失。测试期间浏览器对外请求数为零。[浏览器用例](../../../../tests/community/capability-tool-card.test.mjs)

当日此项登记为「仅迁源码」。与员工姓名标签、手动接续控件联跑，6/6 通过，生产构建和类型检查均通过。后续接入记录见下文。[工作台与执行轨迹](../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)

## 本人助手实际读到的能力

2026-11-27，在个人环境新建一个有描述和正文的测试技能，用固定版 DSH 在本人主聊中调用 `teloa_capabilities`。返回了此次查询时刻、技能名称和描述，以及当前 Agent 已登记的 MCP 工具清单。测试核对了新技能的名称、描述和工具回执，技能正文和本机目录均未出现在观察中。会话仍可使用同一环境里的文件和 Shell；从主聊选段发起的私人侧聊，实际模型请求的工具清单为空。该项真实 Node 测试通过，用时 7.6 秒。原回复中的历史卡片接线另行验收。[真实主聊与侧聊](../../../../tests/community/personal-environment-tools.test.mjs)

## 从原消息重看

2026-11-27，在固定版 DSH 返回查询结果后关闭个人 Node，通过 Firefox 重新登录工作台查看原消息。先让浏览器收到另一调用的编号，页面只提供重试。收到原回执后，桌面上用 Enter 分别定位了原提问和这次工具调用。在 390 像素宽度重新载入，仍能看到相同观察时间和技能说明，模型调用数保持原值。用回复消息、其他执行、普通工具编号或员工身份请求这份清单，分别得到 404 或 403；未登录时得到 401。[本人主聊的真实操作](../../../../tests/community/personal-environment-tools.test.mjs)

另用 120 条合成技能测试超长回执。执行事件通过单个文件引用送达，普通工具列表只携带是否有清单的标志；以同一工具编号替换清单被拒绝。随后注入矛盾结果，原调用转为待核对，详情返回 404。分别降到协议 5、6 后，Node 保留未确认的查询和后续事件；重连协议 7 时按原序号补发。普通工具回执也复验了版本 4 与 5 的切换。[传输、矛盾回执和原消息读取](../../../../tests/community/tool-activity.test.mjs) · [降级与续传](../../../../tests/community/node-protocol-versions.test.mjs)

五份相关测试串行 12/12 通过，用时 72.2 秒。九包生产构建、工作台类型检查、变更文件质量检查、七项 OpenSpec 严格校验和两项文档路径检查均通过。来源登记核对到该卡已进入发行包，C03、S07 现可从原对话实际操作。
