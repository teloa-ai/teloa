# B03 看板时间范围

在 Firefox 的桌面和窄屏上对照了 `61192a3b` 的 [BusinessDashboardPage](../../../../packages/client/ui-workbench/src/client/BusinessDashboardPage.tsx)。原页面使用的时间选项、默认项、按钮组、窄屏下拉和未参与筛选的卡片提示，都由团队的看板及视图驱动。新版读取实际 PostgreSQL，保留数据位置、时间终点和显示版本。[日常使用](../../../../docs/teams/record-views-and-evidence.md#按时间读看板)

| 视口       | 原时间选择器                                                   | 新时间选择器                                                  |
| ---------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1366 × 900 | [原桌面](skeleton-screens/original-business-range-desktop.png) | [新桌面](skeleton-screens/current-business-range-desktop.png) |
| 390 × 844  | [原窄屏](skeleton-screens/original-business-range-narrow.png)  | [新窄屏](skeleton-screens/current-business-range-narrow.png)  |

## 时间和可见范围

- 同一支虚构设备团队有两个实际来源。近 24 小时按来源发生时间和设备检查时间分别查到 2 条，对应 1 条和 2 条缺少可用时间。按平台观察时间查到 6 条。没有参加时间筛选的卡片始终显示全部 6 条。
- 一位员工只获准读第二个来源。他在同一窗口只能看到 1 条，界面中的缺时记录数也是他有权看到的部分。对确有来源覆盖的无匹配时段返回 0，对没有覆盖的时段返回未知。撤权后打开旧明细地址，记录列表为空。
- 最初的来源报告有一个跨三天的缺口。平台补回中间一天后，这一天显示已覆盖，涵盖原缺口的整月仍显示部分覆盖。用补采前的数据位置回查时，保留当时的缺口。
- 用户从数字打开明细时，链接固定范围的起止时刻、数据位置和定义版本。一条迟到记录入库后，刷新原明细还是 2 条。在相同的配置和权限下，从明细返回看板仍是 2 条。点「手动刷新」后变为 3 条，窄屏改选近 7 天得到 4 条。

2026-11-24，社区版独立构建和工作台类型检查通过。日期筛选、网格、两类业务包、安全运营处置统计和团队显示设置五个文件共 7/7 通过，失败、取消和跳过均为 0。实际使用 Firefox 方向键切换桌面选项并核实焦点，在宽 390 像素的页面使用原生下拉选择。

```sh
node --test --test-concurrency=2 tests/community/{dashboard-time-range,dashboard-layout,business-data,report-follow-up,team-presentations}.test.mjs
```

团队包导入会检查重复选项、落在选项外的默认值、时间字段的数据类型，以及是否有任何卡片参加范围筛选。趋势和分类统计另记。[定义与平台接口](../../../../packages/teloa/protocol/src/records/time-range.ts) · [PostgreSQL 与 Firefox 用例](../../../../tests/community/dashboard-time-range.test.mjs)
