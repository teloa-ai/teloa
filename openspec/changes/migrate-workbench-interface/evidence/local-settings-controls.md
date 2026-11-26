# 通用设置中的开发者工具与本机文件入口

基线 `61192a3b` 在通用设置显示「开发者工具」开关。已保存的开关值决定调试信息和文件改动审阅是否显示。另一个「打开配置文件」按钮出现在设置操作区，原宿主须同时确认连接来自本机且有对应文档。[原设置控件](../../../../packages/client/ui-workbench/src/client/SettingsShell.tsx) · [原注册条件](../../../../packages/client/ui-workbench/src/client/settings-integration.ts)

2026-11-26，从原文件取出两个控件，使用固定版 DSH 的开关、原样式和文案与迁入控件分别在 Firefox 取样。每个视口中的两份截图逐像素相同。为方便比较，截图将这两个独立控件放在一起。

| 视口宽度  | 原控件                                                    | 迁入控件                                                 | 取样大小  |
| --------- | --------------------------------------------------------- | -------------------------------------------------------- | --------- |
| 1366 像素 | [桌面](skeleton-screens/original-local-settings-1366.png) | [桌面](skeleton-screens/current-local-settings-1366.png) | 460 × 116 |
| 390 像素  | [窄屏](skeleton-screens/original-local-settings-390.png)  | [窄屏](skeleton-screens/current-local-settings-390.png)  | 374 × 116 |

- 开关快速点两次只提交一次修改，保存成功后呈现对应状态。失败时可用空格键重试。[迁入的开关](../../../../packages/teloa/workbench/src/client/conditional-settings/DeveloperToolsSettings.tsx)
- 本地目标存在时，Enter 和鼠标都可打开该目标。远端连接或当前没有文件时按钮隐藏。切换目标后，上一目标迟到的错误不会出现在新界面里。[迁入的文档入口](../../../../packages/teloa/workbench/src/client/conditional-settings/SettingsDocumentAction.tsx)

两项均登记为「仅迁源码」。浏览器用的是测试偏好和模拟打开回执，不曾访问磁盘文件或发出网络请求。与条件 IM 设置和能力卡联跑，3/3 通过，工作台构建和类型检查通过。正式设置页仍需对应的偏好服务或本机可公开的设置文件。[浏览器验收](../../../../tests/community/local-settings-controls.test.mjs) · [产品选择](../design.md#本地设置文件)
