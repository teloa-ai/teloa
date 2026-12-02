# T07 团队配置历史

从正式团队的业务页打开「团队配置历史」。团队名称、修订列表、时间、选中状态、差异详情和关闭操作沿用原组件。列表中每条修订都注明影响的包或显示设置，可以从浏览器地址重新打开同一项。[原页面要求](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t07) · [迁入组件](../../../../../packages/teloa/workbench/src/client/business/TeamConfigurationHistory.tsx)

| 场景                       | 核对结果                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 两个团队采用相同的五项资源 | 各有独立回执，包和资源的固定版本、摘要和依赖相符。甲团队再次只选看板，回执列出沿用的原看板、视图和记录类型。重复请求只生成一份回执。 |
| 较早的分项采用回执         | 若当时仅保存了新增项，页面说明记录范围。真实选过但未被记录的项目无法追溯。                                                           |
| 比较同一看板不同修订       | 用户在第一版的地址重新比较，可看到最新设置和原版设置及各自的编号。新修订恢复相同内容时，保留两个版本号。                             |
| 翻页时另一设备保存新修订   | 查询原游标能读全之前的 26 条。测试包含同一微秒的多条修订、同一毫秒内的不同微秒。查询他队条目和游标均返回 404。                       |
| 在比较过程中换团队         | Firefox 终止甲团队尚未完成的请求。乙团队只显示自己的包。Escape 可关闭面板，浏览、刷新和比较全程没有团队写请求。                      |

2026-11-25 使用独立 PostgreSQL 和 Firefox 联跑团队配置历史、团队本地展示设置与市场采用。3 个测试文件共 5 项通过，耗时 53 秒，跳过和取消均为 0。原图来自固定 UI 基准 `61192a3b` 的 `TeamConfigurationHistory` 和 `ContextDrawer`，用合成的三个修订打开旧差异。新版图来自已登录的真实工作台，两次修改和一次包采用都有独立的平台记录。桌面视口为 1280 × 880，抽屉宽 520 像素。窄屏视口为 390 × 844，抽屉占满屏宽。[可执行验收](../../../../../tests/community/team-configuration-history.test.mjs) · [平台查询与归属](../../../../../packages/teloa/platform/src/domains/teams/configuration-history.ts)

| 视口 | 原页面                                                                 | 独立工作台                                                              |
| ---- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 桌面 | [原配置历史](skeleton-screens/original-team-configuration-desktop.png) | [平台配置历史](skeleton-screens/current-team-configuration-desktop.png) |
| 窄屏 | [原配置历史](skeleton-screens/original-team-configuration-narrow.png)  | [平台配置历史](skeleton-screens/current-team-configuration-narrow.png)  |
