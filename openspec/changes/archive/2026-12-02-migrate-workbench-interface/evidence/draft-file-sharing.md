# W09、M05 从资源草稿导出选定定义

在 2026-11-25 的 Firefox 验收中，本人从「工作台」来源的草稿点「预览并分享」，选中交班技能，看到固定版本、所需手册和未随包的交接规则。关闭后回到同一草稿。再次打开，选中技能和手册，在接收部署核对这两项后才创建团队。发送方前后的团队、员工、团队资源和计划排期数量相同。[逐页来源](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w09) · [使用说明](../../../../../docs/teams/resource-drafts.md)

| Firefox 视口 | 原分享卡                                                      | 新工作台实际预览                                             |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------------ |
| 1280 × 880   | [桌面原图](skeleton-screens/original-draft-share-desktop.png) | [桌面新图](skeleton-screens/current-draft-share-desktop.png) |
| 390 × 844    | [窄屏原图](skeleton-screens/original-draft-share-narrow.png)  | [窄屏新图](skeleton-screens/current-draft-share-narrow.png)  |

原图用迁移基线 `61192a3b` 的 `TemplateShareDrawer`、`TemplateShareCard` 和原主题渲染同名合成技能。新图取自已登录的资源草稿页。卡片在两个视口的尺寸分别为 491 × 193 和 349 × 227 像素，保留能力图标、标题、未发布状态、说明、资源计数和下载入口。原样本声明了 MIT 许可；新文件没有这项声明，卡片按实际字段呈现。[分享卡源码](../../../../../packages/teloa/workbench/src/client/resource-drafts/TemplateShareCard.tsx) · [抽屉源码](../../../../../packages/teloa/workbench/src/client/resource-drafts/TemplateShareDrawer.tsx)

四份社区测试共 8 项通过，耗时 1 分 38 秒，跳过和取消均为 0。验收使用独立 PostgreSQL 数据库和真实 Firefox，覆盖以下操作。

- 本人勾选资源、全选、清空、改选和取消。仅选视图时清单列出缺少的记录类型及无法携带的显示设置。选齐后，显示设置和符合条件的交接规则均进入文件。
- 本人在另一个页面保存第二版后，原抽屉下载的仍是第一版。测试更换传输中的一个字节，页面要求重新预览，浏览器下载次数为零。重新核对后，接收部署读到的 SHA-256 与第一版一致。
- 所选正文含私人本机路径、带账号的链接或疑似凭据时，预览和下载均被拒绝。错误只给出类别。仅选择另一项安全资源仍能下载。正式团队导出还会在下载时重新检查资料分发权。
- 接收方预览时团队数量不变，确认后只收到选中的技能与手册。另按正式团队导出流程导入含 12 类资源的团队包，核对接收团队的独立绑定。

[草稿分享实测](../../../../../tests/community/draft-file-sharing.test.mjs) · [正式团队导出](../../../../../tests/community/team-export.test.mjs) · [草稿版本和采用](../../../../../tests/community/resource-drafts.test.mjs) · [原起草入口](../../../../../tests/community/resource-drafts-browser.test.mjs)

## 查阅官方投稿入口

2026-11-25，在已核对的草稿和正式团队文件清单中，展开原分享界面的「提交官方审核」可查看投稿指南。实际官方仓库接受作者为一个条目或一个版本提交的 Pull Request，作者可在该请求跟进审核。[官方目录规则](../../../../../docs/architecture/modules/c10-distribution/official-catalog.md#社区作者怎样投稿) · [官方仓库贡献指南](https://github.com/teloa-ai/marketplace/blob/main/CONTRIBUTING.md)

Firefox 在展开时记录到零次对外访问。点击指南后，在测试拦截的外部页签收到一次只含固定指南地址的 GET，无请求正文和来源地址，打开的页签无法访问原窗口。返回草稿仍显示「未发布」。网页在每次重新打开分享窗口时查询当前草稿；已打开的窗口继续校验自己核对过的固定版。三个相关测试文件共 6 项通过，耗时 38 秒。[草稿与打开指南](../../../../../tests/community/draft-file-sharing.test.mjs) · [正式团队入口](../../../../../tests/community/team-export.test.mjs)

## 从原草稿链接进入分享预览

2026-11-28，macOS 整轮和单项复验均在打开原草稿链接时超时，尚未进入预览。验收现在直连隔离部署，在平台返回当前登录会话并送达页面后，等原草稿的控件出现。保留原来的浏览器操作时限。Firefox 实际预览、取消，再下载同一份草稿；独立安装核对收到的文件，官方投稿指南只在点击后打开模拟目标。两个系统完整运行三个文件分享用例均通过，macOS 用时 68.3 秒，Ubuntu 用时 54.5 秒。[草稿文件分享验收](../../../../../tests/community/draft-file-sharing.test.mjs)
