# B07 从原记录打开证据

原版用本仓库 `61192a3b` 的 `EvidenceList` 展示标题、来源和证据说明。新版从员工可以查看的记录进入，卡片显示来源记录号、版本、文件大小和 SHA-256，可以预览或下载该版原件。两组图都使用同一份 18 字节的虚构值班记录。原版使用界面样例，新版通过平台读实际记录和附件。原卡片 `61192a3b:packages/client/ui-workbench/src/client/EvidenceList.tsx` · [文件阅读器](../../../../../packages/teloa/workbench/src/client/artifacts/ArtifactAssetPreview.tsx)

| Firefox 视口 | 原版                                                                | 独立工作台                                                                |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1366 × 860   | [桌面证据卡](skeleton-screens/original-record-evidence-desktop.png) | [从来源记录打开](skeleton-screens/current-record-evidence-desktop.png)    |
| 390 × 844    | [窄屏证据卡](skeleton-screens/original-record-evidence-narrow.png)  | [窄屏来源和文件操作](skeleton-screens/current-record-evidence-narrow.png) |

从员工视角用键盘打开原文件，撤回证据读取权后，打开的面板收起，原下载地址返回 404。重新授权后给同一文件返回等长但摘要错误的内容，页面显示校验失败。本人点击「重新读取」，服务暂时返回 503，再点击后取得原文件。这三次读取使用同一个证据编号和员工身份。按 Escape 关闭后，焦点回到原卡片。[浏览器和真实回执](../../../../../tests/community/verify-report-reader.mjs)

2026-11-25，记录交付、报告核对和业务动作三份测试 4/4 通过，耗时 114.4 秒。工作台成品的翻译键和发布阅读器两份测试 3/3 通过，耗时 24.3 秒。测试扫描到 2051 个不同的静态翻译键。[报告和明细](../../../../../tests/community/report-follow-up.test.mjs) · [发布阅读器](../../../../../tests/community/artifact-publications-browser.test.mjs) · [翻译键检查](../../../../../tests/community/workbench-message-keys.test.mjs)
