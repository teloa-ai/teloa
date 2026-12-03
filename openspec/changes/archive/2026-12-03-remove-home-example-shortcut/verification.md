## 验证范围

2026-12-03，基于 `eff57ff3` 验证首页、市场创建菜单与首次使用流程。

- **打开首页。** Firefox 覆盖十种语言的首页空态，以及已有会话的首页。打开页面时，示例目录请求为零。桌面（1360 × 900）和手机（390 × 844）下，输入区末尾与工作简报的实测间距均为 40 px，两种宽度均可直接看到待办卡片。
- **主动创建示例。** 在本地全新测试数据库和无外网浏览器中，从初始化账号到「市场 → 创建 → 示例团队」走通，示例看板显示发行数据。从同一包创建的正式团队有独立标识、空记录及空账号。测试还覆盖重复点击、回执不匹配后的同包重试，以及关闭菜单或切走页面之后才收到回执。

## 命令与结果

- `pnpm build:community-native`、`pnpm --filter @teloa/workbench typecheck` 均以 0 退出。
- `node --test --test-concurrency=1 --test-reporter=tap tests/community/work-home.test.mjs tests/community/team-example.test.mjs tests/community/team-example-receipts.test.mjs tests/community/team-market.test.mjs` 通过全部 8 项测试。
- 两项临时 Firefox 检查分别实测桌面和手机的布局，以及用 `firstTeamFromBundle` 在新数据库中完成首次使用，均通过。
- `pnpm check:quality`、`git diff --check` 及 `openspec validate remove-home-example-shortcut --strict` 通过。检查 10 份已修改文档中的 235 个本地链接，目标文件全部存在。
- 归档后运行 `openspec validate --all --strict`，全部 13 项通过。

本轮使用本地构建的工作台与测试平台。发行镜像安装和远程部署不在本次界面调整的验收范围内。
