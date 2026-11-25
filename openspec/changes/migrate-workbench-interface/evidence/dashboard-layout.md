# B03 看板卡片、布局与下钻

团队包能分别定义数量、列表和表格卡片。宽屏沿用原看板的 12 列网格，窄屏按卡片顺序阅读。本人在团队显示设置中预览和确认位置后，只改变这支团队的布局。目录显示团队当前采用的卡片数量。[使用说明](../../../../docs/teams/team-display-settings.md) · [B03 迁移范围](../../../../docs/architecture/entrypoints/workbench-migration/business.md#b03)

## 原界面对照

Firefox 用相同的浅色主题、简体中文和两条虚构设备记录渲染 `61192a3b` 的 [BusinessDashboardGrid](../../../../packages/client/ui-workbench/src/client/BusinessDashboardGrid.tsx) 和 [BusinessWidgets](../../../../packages/client/ui-workbench/src/client/BusinessWidgets.tsx)。新版从已登录工作台读取团队的实际看板。下图只截卡片区，两个版本的可用宽度分别对齐到 1062 和 350 像素。表格列名和列表第一列都沿用团队定义。新版在每张卡上补充来源覆盖与截至时间。

| Firefox 视口 | 原卡片区                                                      | 新卡片区                                                     |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------------ |
| 1366 × 900   | [原桌面](skeleton-screens/original-business-grid-desktop.png) | [新桌面](skeleton-screens/current-business-grid-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-business-grid-narrow.png)  | [新窄屏](skeleton-screens/current-business-grid-narrow.png)  |

## 已验证的操作

- 同一视图的数量、列表和表格都读到满足条件的两条记录。用键盘从数字打开明细，显示两行，数据位置与看板一致。打开列表标题得到该行的版本和来源事实。设备的新读数超出筛选范围后，看板剩一条，旧链接仍打开原读数 25。
- 设备团队甲把第一张卡恢复自动排列，另增一张数量卡。同一保存请求重试得到同一回执。甲的目录显示四个组件，使用同一包建立的乙仍显示三个。越过最后一列、卡片相交和零高度均不能通过定义校验。
- 真实设置页可用从 1 开始的行列编辑位置。在预览中把列表从第二行移到第三行，正式看板仍在第二行。取消指定位置后，编辑器收起坐标输入框。
- 首次联跑因卡片同时出现两个按钮，原安全运营看板的下钻用例失败。数值改为可单独打开的版本化明细链接，保留标题旁的原按钮。日期范围、趋势和分组另行验收。

2026-11-24，`pnpm build:community-native` 和工作台 `tsc --noEmit` 通过。下列五个文件在 PostgreSQL 和 Firefox 联跑 7/7 通过，失败和跳过均为 0。

```sh
node --test --test-concurrency=2 tests/community/{dashboard-layout,business-data,team-presentations,team-export,report-follow-up}.test.mjs
```

[布局、键盘和版本回查测试](../../../../tests/community/dashboard-layout.test.mjs) · [两种业务包的访问范围](../../../../tests/community/business-data.test.mjs) · [安全运营的处置统计](../../../../tests/community/report-follow-up.test.mjs)
