# 连接与运行环境中的网页访问设置

2026-11-25，在正式工作台打开「设置 → 连接与运行环境」，用键盘展开「网页搜索与读取策略」，页面提示「当前部署未启用网页搜索与读取策略」。刷新原直达地址 `#settings?section=teloa-native-panels` 后仍可展开。用户可以在同一页查看团队已采用的扩展。网页策略区域没有可编辑控件，浏览器没有发起策略读写或外部请求。[真实安装入口回归](../../../../../tests/community/optional-settings.test.mjs) · [网络专项实施条件](../../../../../docs/architecture/foundation/a5-security-delivery-plan.md)

## 原表单和条件源码

从 `61192a3b` 的 `NativePanelsSettings`、`WebAccessSettings`、表单样式及草稿逻辑迁入。原折叠入口接独立工作台。开关、域名列表、输入框、说明和保存操作保留在条件组件中，其读写接口由挂载者提供。发行包中只有正式入口和关闭状态。[正式入口](../../../../../packages/teloa/workbench/src/client/conditional-settings/RuntimeConnectionSettings.tsx) · [条件表单](../../../../../packages/teloa/workbench/src/client/conditional-settings/WebAccessSettings.tsx) · [构建输入](../../../../../config/workbench-migration-targets.json)

| Firefox 视口  | 同一初始表单的原版和迁入截图                                                                                       | 比对结果                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| 桌面，宽 1366 | [原版](skeleton-screens/original-web-access-desktop.png) · [迁入](skeleton-screens/current-web-access-desktop.png) | 表单 760 × 383 像素，PNG 逐字节相同 |
| 窄屏，宽 390  | [原版](skeleton-screens/original-web-access-narrow.png) · [迁入](skeleton-screens/current-web-access-narrow.png)   | 表单 390 × 492 像素，PNG 逐字节相同 |

两种视口使用同一组虚构网站和内存接口。填网址时表单提示只填域名。切换设置后，原身份保留开关、列表及尚未添加的输入，另一身份看到自己的值。以第 3 版保存时遇到第 4 版，草稿保留。本人再次保存，第 5 版已写入但回执丢失。重新打开后按原请求核对，写入次数保持不变，成功回执清空输入。之后从另一处更改已保存的列表，返回表单可读到新值。[浏览器操作和验收样本](../../../../../tests/community/optional-web-access-settings.test.mjs)

工作台构建和 TypeScript 检查通过。域名输入、重试和保存使用本地合成数据。条件表单的双屏回归 1/1 通过，耗时 5.2 秒。设备、语音、IM 及正式设置入口回归 3/3 通过，耗时 31.5 秒。随后从空部署单独核对原直达地址和团队扩展的实际空状态，1/1 通过，耗时 13.8 秒。十种语言的成品词条检查通过，涉及 2058 个不同的静态键。
