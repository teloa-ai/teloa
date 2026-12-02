# B06 分享固定时点的看板

从同一团队看板的分享按钮进入抽屉。已确认的范围保留在 PNG、CSV 和发送回执中。整包文件另行导出团队的资源定义。[使用说明](../../../../../docs/teams/record-views-and-evidence.md#分享一个时点的看板) · [B06 迁移范围](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b06)

## 原界面和版本

对照 `61192a3b` 的 `BusinessDashboardShare`、图片生成、CSV 和群发送源码。工作台迁入原抽屉的结构、样式、提示和本地绘图逻辑，重新接入平台的团队看板、群成员和附件接口。浅色简体中文的 Firefox 在 1366 × 900 和 390 × 844 下分别打开原版和新版，核对标题、版本和时间、两种下载、群和格式选择、确认及重读。原版样本是客户统计，新版是两条虚构设备读数。文件名分别为 `original-share-desktop.png`、`original-share-narrow.png`、`current-share-desktop.png`、`current-share-narrow.png`。新版测试传入 `TELOA_UI_EVIDENCE` 可在指定目录重取两种视口的截图。[迁入的抽屉](../../../../../packages/teloa/workbench/src/client/business/BusinessDashboardShare.tsx) · [原绘图代码迁入位置](../../../../../packages/teloa/workbench/src/client/business/dashboard-share-image.ts)

## 平台和浏览器操作

- 两个团队使用相同字段。本人看板包含两张卡片，每个卡片按同一时点取得 38 条匹配记录。跨页导出按来源事实逐条核对，未获授权的员工导出为空。请求另一团队的看板、其他员工身份或错误摘要时得不到记录。13 张卡片的样本触及上限，平台返回完整看板及上限状态。
- 浏览器下载实际 PNG 和带 BOM、CRLF 的 CSV。CSV 用字段、版本和来源事实追溯每行，文本带引号和公式前缀时保留转义。图片由当前卡片本地绘制。两个样本均未调用外部模型。
- 只有当前团队有成员的群可选。本人选群后关闭抽屉不会发消息。群附件写入和消息发送分别使用原请求核对；已发送内容的文件摘要及目标由原群保留。跨团队成员在文件获准后可下载同一份 CSV，来源看板的鉴权仍由原团队执行。

[真实平台与 Firefox 验收](../../../../../tests/community/dashboard-share.test.mjs) · [群文件授权与撤回](../../../../../tests/community/group-files.test.mjs) · [快照读取](../../../../../packages/teloa/platform/src/domains/views/dashboard-share.ts)

## 验证记录

2026-11-25，平台处理过上传请求后丢失回执，Firefox 重试使用相同的文件请求号和摘要。已写入的群消息在刷新后只查原回执。消息请求未抵达平台时，刷新只查询，点击「核对并继续原发送」才提交，前后两次的内容、文件和请求号完全相同。另一次联跑发现群文件操作菜单在同群刷新时会关闭。修正后，打开菜单的同时从另一端写一条群消息，文件列表完成重读，仍能撤回该文件，另一页的预览随即失效。[群文件双页操作](../../../../../tests/community/group-files-browser.test.mjs)

看板下载、发送恢复、群文件和固定发布副本共四份测试、6/6 通过，用时 1 分 30 秒。看板读取、下钻与快照另外两份测试 4/4 通过，用时 1 分 10 秒。B01–B07 的团队制作、数据接入、跨安装导入和外部动作等 33 项业务联验见[看板和业务联验](dashboard-layout.md#看板暂时读不到时)。两组看板测试有重叠用例。
