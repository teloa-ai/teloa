# S07 从设置核对组件状态

2026-11-23，在 Firefox 中从原工作台和独立工作台的「设置 → 组件状态」分别进入。桌面左侧菜单、窄屏横向导航、搜索框和可展开的组件卡片沿用原界面。

| Firefox 窗口 | 原工作台                                                           | 独立工作台                                                        |
| ------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 1366 × 900   | [桌面原图](skeleton-screens/original-component-status-desktop.png) | [桌面实测](skeleton-screens/current-component-status-desktop.png) |
| 390 × 844    | [窄屏原图](skeleton-screens/original-component-status-narrow.png)  | [窄屏实测](skeleton-screens/current-component-status-narrow.png)  |

原工作台搜索 `session` 后查看 DSH 宿主提供的组件。新版从同一设置入口选中一台配对电脑，展开它实际安装的 DSH 引擎。原设置壳来自 `SettingsShell.tsx`，卡片、键盘展开和分组样式来自固定版 DSH 的 `ui-settings-plugin-inventory`。迁入源码及构建入口可从[来源清单](../../../../../config/workbench-migration-targets.json)的 S07 行复查。[组件页面](../../../../../packages/teloa/workbench/src/client/components/ComponentsPage.tsx)

## 实测

- 平台使用上游 Cordis 注册模块。在同一进程挂载、卸下并重新挂载工作台，组件查询分别返回已运行、未注册和已运行。未登录请求返回 401，员工身份请求返回 403。
- 个人电脑使用真实 Teloa Node 和固定版 DSH 适配器，报告里的两个包名和版本与安装清单一致。另一个团队使用脚本化 Node 报告合成版本，始终能区分两个归属。查询期间没有调用模型。
- 个人电脑断开后，旧协议 Node 用原身份接回。平台保留原报告时间，并拒绝未经协商发送的版本报告。已协商但未标识引擎的 Node 再次接回后，新报告将引擎显示为未知。撤销另一团队的配对后仍可查看其历史报告。
- 新版从搜索框查找平台模块，再切换到团队环境。团队从无报告变为在线并报告版本、随后断开，页面自动更新并保留所选团队。窗口缩至 390 像素时，设置栏中选中的栏目仍完全可见，面板无横向溢出。

实际命令为 `node --test --test-concurrency=2 tests/community/component-status.test.mjs tests/community/diagnostic-copy.test.mjs tests/community/workbench-display.test.mjs tests/community/node-recovery.test.mjs`。9 项通过，覆盖 PostgreSQL、已配对 WebSocket 和真实 Firefox。最后一次构建后单跑组件专项，2 项通过。[组件专项](../../../../../tests/community/component-status.test.mjs) · [用户操作](../../../../../docs/deployment/pair-a-computer.md#核对组件状态)

`pnpm test:platform` 通过 8 项。复跑离线 Node 验收时，临时安装沿用了手写包清单，漏掉平台依赖的 SDK。改为按当前工作空间依赖及各包的发行清单复制文件，再执行 `pnpm test:node-protocol`，未安装 DSH、未提供模型密钥的环境通过 5 项。[离线验收入口](../../../../../tests/community/run-node-offline.mjs)

此处验收的是已安装组件及报告来源。扩展按目标环境启停、启停后菜单的变化和更换正式 DSH 组合分别在 R07 和 M06 验收。
