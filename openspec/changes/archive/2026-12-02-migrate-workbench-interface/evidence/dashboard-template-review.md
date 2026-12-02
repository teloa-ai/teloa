# B06 看板模板的版本比较

从基线 `61192a3b` 的 `BusinessDashboardUpgradePanel.tsx` 迁入版本选择、冲突对照、恢复模板配置、待核对回执和原样式。新组件的输入是已选团队的本地配置版本及候选内容摘要。首版市场通过现有的准备流程另建团队。看板原地升级和恢复仍按 C10 暂缓，本次只验这块独立界面。[B06 来源](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b06) · [首版重复导入](../../../../../docs/architecture/modules/c10-distribution/file-import-and-sharing.md#首版重复导入c10-d03) · [迁入组件](../../../../../packages/teloa/workbench/src/client/market-preparation/BusinessDashboardUpgradePanel.tsx)

Firefox 分别渲染原组件和迁入组件。两次都从合成的设备看板 2.0.0 打开 3.0.0 候选版本，对同一张状态卡选择「保留本地修改」。桌面面板为 1264 × 730 像素，两个版本逐像素相同。390 像素宽的窗口把双栏改为上下排列，面板为 374 × 951 像素，两份截图也逐像素相同。

| 视口 | 原组件                                                             | 迁入组件                                                          |
| ---- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 桌面 | [原版桌面](skeleton-screens/original-dashboard-review-desktop.png) | [新版桌面](skeleton-screens/current-dashboard-review-desktop.png) |
| 窄屏 | [原版窄屏](skeleton-screens/original-dashboard-review-narrow.png)  | [新版窄屏](skeleton-screens/current-dashboard-review-narrow.png)  |

键盘打开比较后，须选定版本并处理每项冲突才能继续。组件将选中的版本、摘要和逐项选择交回调用方。本地配置版本变更后，须重新选择。恢复模式可查看较早版本，已有待核对请求时只能核对原操作。测试中页面没有发出网络请求。正式构建的 B06 入口仍为导出与团队市场，来源清册把比较面板列为「仅迁入源码」。

2026-11-24，联跑 `dashboard-review` 和 `team-package-editions` 两份测试文件，3 项通过。其中整包重试和另建使用真实 PostgreSQL 及 Firefox。两种模板比较分别在独立浏览器夹具内验收。工作台类型检查和 `pnpm check:workbench-sources --row B06` 通过。[看板比较测试](../../../../../tests/community/dashboard-review.test.mjs) · [整包与员工模板测试](../../../../../tests/community/team-package-editions.test.mjs)
