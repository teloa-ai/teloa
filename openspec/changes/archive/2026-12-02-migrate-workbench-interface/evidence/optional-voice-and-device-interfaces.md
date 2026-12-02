# 设备配对、语音服务设置和员工电脑

这三个界面来自工作台基准 `61192a3b`。新工作台保留源组件和样式。设备接入和语音服务通过界面参数提供，员工电脑接收对应员工的设备状态及预览。发行工作台列出语音服务与硬件连接设置，打开时分别说明当前部署可用的功能。员工电脑接管按 D4 的条件。网页录音转写另有已接通的入口。[S09、S10 迁移范围](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s09) · [网页语音回到原草稿](../../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r08-网页语音回到原草稿)

| 界面     | 对照的原操作                                                          | 本次验收                                                                                                                                                                                                                                                                                                                                                 |
| -------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 硬件连接 | 「管理设备」打开 USB 配对抽屉，可以分别选择允许提交工作、允许设备审批 | 两种屏宽下，未勾选时按钮禁用。关闭抽屉没有发起请求。明确允许提交工作后，模拟设备只收到一次未包含审批权限的配对请求，随后可以取消。设备说明采用产品定名「Teloa 助手」。[界面](../../../../../packages/teloa/workbench/src/client/conditional-settings/DirectDeviceSettings.tsx) · [产品名称](../../../../../docs/product/concepts/people-and-identity.md) |
| 语音设置 | 切换播报厂商、浏览音色、另选识别来源、打开本地识别模型管理            | 两种屏宽下，查看音色和切换来源保留为草稿。无凭据时试听、应用音色均不可用。点击准备本地识别，只调用对应的导航回调。[界面](../../../../../packages/teloa/workbench/src/client/conditional-settings/MiniMaxVoiceSettings.tsx)                                                                                                                               |
| 员工电脑 | 看员工身份和团队、放大桌面、用 Escape 恢复、回员工详情或对话          | 放大后恢复原按钮焦点。两个入口都携带同一员工编号。离线占位保留；匹配员工的已连接预览可展示，其他员工的图和外部图片地址均未加载。「申请接管」始终禁用。[界面](../../../../../packages/teloa/workbench/src/client/employee-computer/EmployeeComputerPage.tsx)                                                                                              |

## 浏览器与发行入口

2026-11-24 在 Firefox 分别打开基准组件和新组件，使用同一组合成输入、字体、主题和窗口大小。1366 × 880 与 390 × 880 两组图中，语音设置、员工电脑逐像素一致。设备配对保留原布局和操作顺序，授权文字改用产品定名。可用 `TELOA_UI_EVIDENCE` 重新导出迁入组件截图。[浏览器操作及截图入口](../../../../../tests/community/optional-settings.test.mjs)

| 对照            | 原版                                                            | 迁入后                                                         |
| --------------- | --------------------------------------------------------------- | -------------------------------------------------------------- |
| 设备配对 · 桌面 | [基准](skeleton-screens/original-device-pairing-desktop.png)    | [迁入](skeleton-screens/current-device-pairing-desktop.png)    |
| 设备配对 · 窄屏 | [基准](skeleton-screens/original-device-pairing-narrow.png)     | [迁入](skeleton-screens/current-device-pairing-narrow.png)     |
| 语音设置 · 桌面 | [基准](skeleton-screens/original-voice-providers-desktop.png)   | [迁入](skeleton-screens/current-voice-providers-desktop.png)   |
| 语音设置 · 窄屏 | [基准](skeleton-screens/original-voice-providers-narrow.png)    | [迁入](skeleton-screens/current-voice-providers-narrow.png)    |
| 员工电脑 · 桌面 | [基准](skeleton-screens/original-employee-computer-desktop.png) | [迁入](skeleton-screens/current-employee-computer-desktop.png) |
| 员工电脑 · 窄屏 | [基准](skeleton-screens/original-employee-computer-narrow.png)  | [迁入](skeleton-screens/current-employee-computer-narrow.png)  |

在真实 Cordis 平台登录，从原设置菜单分别进入设备、语音及 IM 页面，刷新后保持所选项。设备配对、实时通话和 IM 都显示未启用，网页语音仍从对话框进入。此过程中没有配对、桌面传输、IM 或厂商语音请求。[发行物源码清单](../../../../../config/workbench-migration-targets.json)

工作台 TypeScript 检查、S09/S10 的源码清单、两项新增浏览器回归，以及组件状态、本地转写、执行环境、整包和市场评价的 11 项相邻回归均通过。

本轮验收针对这三个视图。IM 渠道、员工实时通话界面和完整轨迹面板见各自的逐页记录。真实硬件、云端语音和员工桌面连接按原功能条件验收。[逐页记录](page-acceptance/library-market-settings.md)

2026-11-25，网页识别的 MiniMax 选项已接入平台设置。原播报面板的条件验收继续独立保留。[网页转写和来源切换](minimax-recognition.md)
