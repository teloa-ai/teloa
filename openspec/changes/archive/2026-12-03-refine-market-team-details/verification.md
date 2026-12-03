# 市场 AI 团队详情验证

2026-12-03，基线 `9afcc10e`。在本地社区版工作台通过市场团队卡片打开「安全运营团队」，使用合成工作空间验证两个页签。

## 界面与操作

- M01、M02 的团队包身份与来源可在页头核对。市场目录和详情使用相同团队图案，校验摘要仍可展开。Firefox 在 1440 像素宽的窗口中测得，从团队标题到第一项资源的距离由 290 像素降至 217 像素。
- 「包含资源」在桌面并排显示卡片和预览，窄屏上下排列。浏览器测试覆盖分类、名称搜索、空结果、清除后焦点、键盘选择、Tab 进入预览、依赖、从单项资源直达对应预览及返回市场原条目。1366 与 390 像素窗口的页签均无横向溢出。
- 「准备团队」将目标、名称或资源选项、依赖数量及确认操作放入同一表单区域。1440 像素宽时，名称与目标控件高度均为 40 像素，390 与 320 像素宽时为 44 像素。Firefox 实际切换新建和已有团队，核对选中资源及其依赖，验证空名称或未选资源时禁止提交。
- 实际浏览与截图覆盖 1440、960、390、320 像素宽的窗口，其中 960 像素使用深色主题。采用、重复创建确认、版本匹配、回执恢复和草稿浏览由下列社区版测试覆盖。

## 命令与结果

- `pnpm build:community-native`、`pnpm --filter @teloa/workbench build` 与 `pnpm --filter @teloa/workbench typecheck` 均通过。构建仍报告 Zod 的 Rollup 注释和产物大小提示。
- `node --test --test-reporter=tap --test-concurrency=2 tests/community/market-directory-navigation.test.mjs tests/community/team-market.test.mjs tests/community/team-package-editions.test.mjs tests/community/market-compatibility.test.mjs tests/community/resource-drafts-browser.test.mjs` 通过 10/10 项测试。
- `pnpm check:workbench-sources` 通过，53 个页面均有目标文件。`pnpm check:quality --base 9afcc10e` 与 `git diff --check` 通过。
- `openspec validate refine-market-team-details --strict` 通过。归档后运行 `openspec validate --all --strict`，13 项全部通过。

本次范围为本地工作台界面。社区版全量分片、其他浏览器及远程部署未运行。
