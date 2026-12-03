# 右栏工具和目录选择验证

2026-12-03 在 `codex/post-refactor-polish` 的工作台源码上验证。开始时的提交为 `53cf622f`。分支同期的团队页面提交为 `4fcc28da`。

## 界面及交互

- 在 1500 × 960 的桌面和 390 × 844 的窄屏打开「开始」。核对四个入口的对齐和点击区域、两侧留白、「更多工具」的固定与取消固定，以及新标签、分栏、全屏、浮动和收起。
- 在 Firefox 浏览器工具内输入地址，验证同源地址拒绝、两个本地拦截的测试网页、前进、后退、刷新、独立窗口、网页内跳转后的地址状态、两个标签的独立历史以及关闭后返回的焦点。首次发现窄屏卡片被裁切，修正网格列的最小宽度后重新截图。
- 用私人对话实际产生的两轮记录，点击「会话数据诊断」，展开原生日志、轮次分组和平台确认事件。复查原有的上下文面板、轨迹、统计、工作概览和任务返回焦点。
- 在项目目录弹窗与文件树中核对相同目录的优先顺序和行样式。进入子目录、返回父级、取消，再实际确认目录，验证只有确认后另一个浏览器标签才收到所选环境和目录。验证主机、容器和员工对话的原有环境边界。
- 使用 `TELOA_UI_EVIDENCE=<本地截图目录>` 可让下方首组测试输出 `sidebar-start-desktop.png`、`sidebar-start-mobile.png`、`sidebar-session-diagnostics.png` 和 `composer-directory.png`。网页导航使用本地测试内容，窄屏验证采用 Firefox 视口。

## 自动检查

- `node --test --test-concurrency=1 tests/community/{working-files-browser,conversation-overview,composer-inspection}.test.mjs` 通过 9 项。补入关闭网页标签、恢复焦点、从 Shell 菜单启动真实终端并核对环境及 Shell 的断言后，`node --test --test-name-pattern='sidebar tools start' tests/community/working-files-browser.test.mjs` 通过。
- `node --test --test-concurrency=2 tests/community/{conversation-environments-browser,workbench-shortcuts,reply-working-files-browser,interactive-terminal-browser,working-html-preview,working-image-preview,working-office-preview,working-pdf-preview,working-source-preview,working-spreadsheet,diagnostic-copy,desktop-open-workbench,side-chats-browser,workbench-display,dialogue-material-sources}.test.mjs` 首次通过 21/29 项。其余用例在默认代理下访问回环平台超时。相关 Firefox 用例改用仓库现有回环启动器，再执行 `node --test --test-concurrency=1 tests/community/{conversation-environments-browser,diagnostic-copy,working-html-preview,working-image-preview,working-office-preview,working-pdf-preview,working-spreadsheet}.test.mjs`，10/10 通过。两组覆盖的 29 个不同用例均通过。
- `pnpm --filter @teloa/workbench typecheck`、`pnpm --filter @teloa/workbench build` 通过。构建输出仍包含 Vite 分块体积及 Zod 注释提示。
- `pnpm check:workbench-sources --dsh <DSH工作副本>` 核对了官方固定提交及实际源文件。注册表、开始页和网页导航的逐文件对应关系见 `config/workbench-dsh-sources.json`。

- Compose 的主机配对验收从头构建镜像时遇到 npm 登记源连接重置，达到 480 秒时限。用本地已有平台镜像叠加本次编译的工作台，核对镜像内与本地 `dist/index.html` 的 SHA-256 一致，再以 `TELOA_PLATFORM_IMAGE=teloa-sidebar-ui:verify-c414 TELOA_NODE_IMAGE=teloa-node:community TELOA_WORKER_IMAGE=teloa-worker:community node --test tests/community/personal-node-compose.test.mjs` 执行，1/1 通过。隔离验收栈及临时镜像标签已清理。以上共验证 39 个不同用例。
- `pnpm test:repo` 通过 25 项。`pnpm check:quality --base 4fcc28da` 及 `git diff --check` 通过。
- `openspec validate compose-workbench-sidebar-tools --strict` 通过，归档同步两项右栏及目录选择需求。`openspec validate --all --strict` 在归档前通过 14 项，归档后通过 13 项。
