# W01 全局搜索、对象链接与后退

2026-11-23。原搜索弹窗、结果行、页签、键盘回环和窄屏样式取自当前工作区基准 `61192a3b`。独立工作台使用平台的登录身份和 `GET /api/work/search`，订阅原有工作台事件流。分类计数与分页来自同一次查询。[页面清单](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w01) · 原组件 `61192a3b:packages/client/ui-workbench/src/client/WorkspaceSearch.tsx` · [迁入的组件](../../../../../packages/teloa/workbench/src/client/work-search/WorkspaceSearch.tsx)

| 操作           | 核对结果                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 桌面键盘与窄屏 | 放大镜和 Ctrl+K 打开弹窗，输入框获得焦点。Tab 在其中循环，Esc 关闭后回到触发器。390 像素宽度下可以横向选择分类，Enter 打开原群。首次读取失败后重试保留输入。       |
| 翻页和后退     | 打开资源第二页中的一项，刷新后仍是目录中同一版本。后退时核对原选项、页码和滚动像素；更换查询时旧分页游标失效。                                                     |
| 资料和对话     | 本人能找到原件和明确允许检索的团队版本。撤回后，原团队链接返回 404，本人原件仍可读。私下侧聊、已归档对话没有进入全局目录。查会话正文时，结果链接指向实际的消息号。 |
| 员工和应用     | 同名员工按团队和员工号打开。已接入的 HTTP 应用按团队连接及 Node 就绪状态列出，搜索结果只传标题和引用，各员工的调用授权继续由执行入口检查。                         |

[原版桌面](skeleton-screens/original-workspace-search.png) · [新版桌面](skeleton-screens/current-workspace-search.png) · [原版窄屏](skeleton-screens/original-workspace-search-mobile.png) · [新版窄屏](skeleton-screens/current-workspace-search-mobile.png)

原组件和独立工作台在 Firefox 中搜索同一个虚构协作群。桌面显示全部分类，窄屏选择群。新版通过真实平台和 PostgreSQL 读取群、消息与团队，另用两支独立团队验证归属。原组件的焦点回环测试另行通过。独立工作台的数据库、HTTP 接口和浏览器检查见 [全局搜索用例](../../../../../tests/community/workspace-search.test.mjs)。本页覆盖 W01 的搜索操作。六项主导航的归并见[团队目录与侧栏固定项](team-directory.md)。

本轮运行 `pnpm test:workspace-search` 通过 4 项。团队绑定、市场、资料、对话目录和工作台快捷键回归通过 11 项。`pnpm --filter @teloa/workbench typecheck`、`pnpm check:quality` 及 `openspec validate --all --strict` 通过。构建仍报告已有的大分块提醒。

## 核对市场搜索的第二页

冻结提交 `7e1af449` 的整套回归曾在点击市场条目后等不到对应标题；同一提交独立重跑该文件 4/4 通过。原用例只观察列表结束加载和第 18 行的文字，无法从失败日志判断当时打开了哪个版本。[原始运行](../../2026-12-02-integrate-community-backend/verification/community-suite-workbench.md#冻结提交-7e1af449)

本轮先等平台返回带有第二页游标的查询，按响应中的条目名称找到选项，并核对实际打开的条目编号、版本和标题。刷新仍打开该版本，后退回到原第 18 行并恢复滚动位置。搜索与可见性四项测试全部通过，耗时 46 秒。[测试](../../../../../tests/community/workspace-search.test.mjs)

## 按下消息搜索时改变窗口宽度

2026-11-30，独立 Ubuntu 的 `912c16e9` 整轮在从全局搜索转到对话目录时超时。在后续候选用真实鼠标按住搜索消息的选项，从 390 像素放宽窗口，确认选项移出原指针位置，再松手。修复前仍停留在搜索弹窗，复现了相同的路由等待。

该选项沿用工作台的鼠标按压处理。相同操作打开带原关键词的对话目录。从目录打开原消息，再后退两次，仍能回到原搜索。macOS 工作台构建和类型检查通过。Ubuntu 先校验同一工作台包和测试文件的 SHA-256。两端搜索回归各通过 4/4，零跳过，分别用时 114.7 秒和 85.2 秒。仍逐项核对原对象、分页和撤回后的读取权限。[Firefox 用例](../../../../../tests/community/workspace-search.test.mjs)

## 按下市场结果时改变窗口宽度

2026-12-01，核对 `424b74e1` 独立 Ubuntu 整轮在第二页市场选项上的偶发点击超时。在修正前的 `e51f452d` 工作台，用真实鼠标在 390 像素视口按住平台返回的第二页第 18 个结果。把窗口放宽至 1366 像素，确认选项移出原指针位置，再松开。搜索仍停留在弹窗，市场地址在 8 秒内未出现。此步骤复现了布局改变导致的点击丢失。整轮偶发超时的触发条件仍未确认。

搜索结果共用消息搜索选项已有的鼠标按压处理。相同操作打开原对象编号和版本，刷新可重开该版本，后退仍回到第二页原选项和滚动位置。macOS 和独立 Ubuntu arm64 分别运行 `node --test --test-reporter=tap --test-concurrency=1 tests/community/workspace-search.test.mjs` 的同一份用例，各通过 4/4，零失败、取消和跳过，用时 61.3 秒和 52.7 秒。macOS 的工作台类型检查和生产构建通过，Ubuntu 对 699 个同版构建文件逐项核对 SHA-256 后运行。[测试步骤](../../../../../tests/community/workspace-search.test.mjs) · [原整轮记录](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#424b74e1-的独立-ubuntu-整轮结果)
