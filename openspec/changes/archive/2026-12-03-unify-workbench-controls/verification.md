# 验证记录

2026-12-03，以本地平台测试实例、已构建的社区版工作台和合成团队资料验收。

## 覆盖范围

- 对 `packages/teloa/workbench/src` 的 TSX 做语法树盘点。交付版本包含 183 处原生选择框（109 个文件）与 1,437 处原生按钮（367 个文件）。共享样式作用于访客和已登录工作台的实际根节点。复核了原生选择框的行内样式、页面强制覆盖、独立箭头和浮层的挂载位置。
- 在 1440 像素桌面视口读取 15 种页面及弹窗状态的实际控件，核对位置、内边距、边框、图标和外观。包含访客、登录弹窗、首页、会话、团队及员工、业务、项目、任务、资料及发布记录、市场、通用设置、模型和组件设置。
- 在 Chrome 中执行 44 次点击，包括项目创建后取消、资料操作菜单、市场全部 15 个分类、目录版本、团队业务视图、员工筛选、会话轨迹与统计、模型菜单、发布规则及语言菜单。大范围代码检查与有数据场景的实际点击分别计数。
- 桌面表单选框高 40 像素，使用相同的内边距、圆角与指示图标。对话工具栏用紧凑尺寸。390 × 844 触控视口下，发布筛选、刷新和发布规则均至少高 44 像素。单选保持浏览器键盘与触屏行为。高对比模式交给系统绘制原生选择指示。
- 在设置中实际切换到深色、打开语言菜单。在独立测试环境中验证发布和撤回、会话归档和删除确认、团队目录以及市场预览。使用延迟的模型响应复查了菜单正在加载时按 Escape 后的焦点。

## 验收命令

| 验证                               | 命令                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Firefox 控件、页面、访客与显示设置 | `node --test --test-concurrency=1 tests/community/workbench-controls.test.mjs tests/community/workbench-page-details-browser.test.mjs tests/community/workbench-entry-browser.test.mjs tests/community/workbench-display.test.mjs`                                                                 |
| Chrome、WebKit 的控件与触控行为    | 分别以 `TELOA_CONTROL_BROWSER=chrome` 和 `TELOA_CONTROL_BROWSER=webkit` 运行 `node --test tests/community/workbench-controls.test.mjs`                                                                                                                                                             |
| 员工目录与业务流程                 | `node --test --test-concurrency=1 tests/community/team-roster.test.mjs` 和 `node --test --test-concurrency=1 tests/community/conversation-management.test.mjs tests/community/preset-section.test.mjs tests/community/artifact-publications-browser.test.mjs tests/community/team-market.test.mjs` |
| 文件侧栏与预览                     | `node --test --test-concurrency=1 tests/community/working-office-preview.test.mjs tests/community/working-files-browser.test.mjs`                                                                                                                                                                  |
| 工程                               | `pnpm --filter @teloa/workbench typecheck`、`pnpm --filter @teloa/workbench build`、`pnpm check:workbench-sources`、`pnpm test:repo`、`pnpm check:quality --base 81eabb1a`                                                                                                                         |

Firefox 的控件、页面、访客和显示设置 8 项通过，Chrome 和 WebKit 各 1 项通过。员工目录 5 项通过。会话管理、预设、发布与市场合计 9 项通过，最终构建上的发布记录复测 2 项通过，文件侧栏与预览 6 项通过，仓库检查 25 项通过。工作台类型检查、正式构建与源码清单检查通过。

归档时分支已包含首页与会话统计提交 `81eabb1a`。在该版本上重新编译平台、协议依赖及工作台，复跑三种浏览器的控件专项和 Firefox 窄屏目录用例，4 项全部通过。类型检查和比较该提交的代码质量检查均通过。`openspec validate --all --strict` 的 13 项校验全部通过。

移动端在浏览器触控模拟中验证，未做手机真机测试。系统原生选项面板的最终绘制因浏览器和操作系统而异。本次未运行完整社区版端到端套件。
