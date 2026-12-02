# 通用设置中的开发者工具与本机文件入口

基线 `61192a3b` 在通用设置显示「开发者工具」开关。已保存的开关值决定调试信息和文件改动审阅是否显示。另一个「打开配置文件」按钮出现在设置操作区，原宿主须同时确认连接来自本机且有对应文档。原设置控件 `61192a3b:packages/client/ui-workbench/src/client/SettingsShell.tsx` · 原注册条件 `61192a3b:packages/client/ui-workbench/src/client/settings-integration.ts`

2026-11-26，从原文件取出两个控件，使用固定版 DSH 的开关、原样式和文案与迁入控件分别在 Firefox 取样。每个视口中的两份截图逐像素相同。为方便比较，截图将这两个独立控件放在一起。

| 视口宽度  | 原控件                                                    | 迁入控件                                                 | 取样大小  |
| --------- | --------------------------------------------------------- | -------------------------------------------------------- | --------- |
| 1366 像素 | [桌面](skeleton-screens/original-local-settings-1366.png) | [桌面](skeleton-screens/current-local-settings-1366.png) | 460 × 116 |
| 390 像素  | [窄屏](skeleton-screens/original-local-settings-390.png)  | [窄屏](skeleton-screens/current-local-settings-390.png)  | 374 × 116 |

- 开关快速点两次只提交一次修改，保存成功后呈现对应状态。失败时可用空格键重试。[迁入的开关](../../../../../packages/teloa/workbench/src/client/conditional-settings/DeveloperToolsSettings.tsx)
- 本地目标存在时，Enter 和鼠标都可打开该目标。远端连接或当前没有文件时按钮隐藏。切换目标后，上一目标迟到的错误不会出现在新界面里。[迁入的文档入口](../../../../../packages/teloa/workbench/src/client/conditional-settings/SettingsDocumentAction.tsx)

这次取样时，两项均登记为「仅迁源码」。浏览器用的是测试偏好和模拟打开回执，不曾访问磁盘文件或发出网络请求。与条件 IM 设置和能力卡联跑，3/3 通过，工作台构建和类型检查通过。[浏览器验收](../../../../../tests/community/local-settings-controls.test.mjs) · [本地设置文件的待确认事项](../design.md#本地设置文件)

## 在两台设备查看同一份诊断

2026-11-27，通用设置的原开关接入平台的 `/api/settings/display`。默认开启。浏览器首次收到本人设置前，诊断仍可显示执行状态和 Node，收到已生效的设置后才展示引擎会话编号和已确认事件序号。开关保存在本部署的本人设置中。旧页面修改字体或主题时会保留此项选择。[工作台设置](../../../../../packages/teloa/workbench/src/client/display/DisplaySettings.tsx) · [保存与并发核对](../../../../../packages/teloa/platform/src/domains/profiles/display.ts)

Firefox 在桌面打开一轮实际记录的执行。另一浏览器会话以 390 像素视口登录，在设置中用空格切换开关。模拟响应声称已保存了一个不存在的版本时，页面读回当前设置并保留原值。第二次操作收到真实回执后，已打开的桌面诊断收起技术字段，仍能读到执行结果。窄屏刷新后重新开启，桌面随即显示原编号，两次模型尝试的账本记录均保留。[跨设备验收](../../../../../tests/community/model-receipts.test.mjs) · [默认值、旧数据及旧客户端](../../../../../tests/community/workbench-display.test.mjs)

文件改动审阅已迁入原文件卡、逐行对照与右栏选择器。正式对话的差异读取仍由 S03 跟踪。[文件审阅取样](turn-file-review.md) · [HTML 预览的启动条件](../design.md#开发者工具和-html-文件预览)

三个测试文件 `model-receipts.test.mjs`、`workbench-display.test.mjs`、`local-settings-controls.test.mjs` 串行运行，5/5 通过，用时 1 分 43 秒。协议包、平台和工作台构建通过，工作台类型检查及固定 DSH 源码的 S03 清册核对通过。

另从本人预设设置、静态 HTML 阅读器和实际构建使用的词条复验，3/3 通过，用时 53 秒。[本人预设](../../../../../tests/community/private-preset-settings.test.mjs) · [HTML 阅读器](../../../../../tests/community/working-html-preview.test.mjs)
