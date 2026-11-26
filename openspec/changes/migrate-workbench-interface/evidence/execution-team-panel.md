# C03 对话标题栏的智能体团队

原工作台的默认配置装配了 DSH Agent Teams。对话标题栏里的「智能体团队」可查看这一次执行的临时成员、状态、共享任务与依赖，点击成员会交给原宿主打开其会话。这些数据来自 DSH 执行。业务团队和员工名册由平台独立维护。[原装配位置](../../../../scripts/runtime/profile.mjs) · [固定源码清册](dsh-browser-packages.md)

迁入 `TeamAction`、原样式及中英文文案，复用已迁入工作台的图标、状态点、提示及浮层定位。组件接收单次执行可见的成员和任务。缺少公开详情引用、成员正在准备或加载失败时，成员按钮不可用。原生会话的读取、是否允许直接和临时队友续聊仍待对齐。当前发行入口未装配此面板。[目的源码](../../../../packages/teloa/workbench/src/client/conversation/agent-team/TeamAction.tsx) · [上游许可](../../../../packages/teloa/workbench/public/licenses/deepseek-harness.txt)

| Firefox 视口 | 原标题栏面板                                               | 独立工作台组件                                                |
| ------------ | ---------------------------------------------------------- | ------------------------------------------------------------- |
| 1366 × 900   | [原桌面](skeleton-screens/original-agent-team-desktop.png) | [迁入后桌面](skeleton-screens/current-agent-team-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-agent-team-narrow.png)  | [迁入后窄屏](skeleton-screens/current-agent-team-narrow.png)  |

2026-11-25，在相同的浅色主题、三名合成成员和一项有依赖的任务下，分别用键盘打开固定版原组件和迁入组件，展开任务说明，打开可选成员，再按 Escape 返回标题按钮。两对面板裁图分别为 500 × 337、358 × 337，同一视口对应的 RGB 像素逐点相同。

独立组件测试还在打开后撤回成员详情入口，清除当前执行可见资料，再切到另一次执行。被撤回的入口立即禁用，旧任务清除，打开新面板只显示新执行的成员。测试核对了点击所用的公开详情引用，浏览器网络和 WebSocket 请求数均为零。[Firefox 操作](../../../../tests/community/agent-team-panel.test.mjs) · [合成输入](../../../../tests/community/optional-settings/agent-team-fixture.tsx)

联合运行智能体团队、轨迹和右侧面板三份用例，9/9 通过，耗时 37.1 秒，跳过和取消均为 0。工作台类型检查和正式构建通过。

2026-11-26，本人确认继续交办回到原主聊。正式页面还需用实际执行中的队友验证。[已定范围](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#本次执行的临时队友)
