# Verification

2026-12-03 于 macOS 验证，基线 `9bec675e`，使用本地构建和临时测试工作空间。

## 入口与状态

- 桌面 Firefox 登录后打开头像菜单，可以选择账号或暂停。键盘打开后按 Escape 将焦点还给头像，后台版本没有变化。
- 在已有一项后台工作时从菜单暂停，桌面顶栏显示一项仍在运行。工作停止后显示已暂停。同一登录的 390 像素宽设置页也能看到状态，点击可见的「恢复」后两页都收起提示。
- 模拟暂停请求返回 503，工作空间继续运行，界面提示结果未确认。再次从菜单暂停复用原请求编号，平台只记录一次有效暂停。
- 核对 1360 像素桌面和 390 像素窄屏截图。在窄屏上，「恢复」文字、按钮和头像均可见。

## 执行记录

- `pnpm build:community-native` 和 `pnpm --filter @teloa/workbench typecheck` 退出 0。
- `node --test --test-reporter=tap --test-concurrency=1 tests/community/{background-control,working-image-preview,workbench-entry-browser,workbench-login,workbench-display,task-command-recovery,project-private-preferences}.test.mjs` 退出 0，共 13 项通过。覆盖工作台跨页暂停及恢复、账号弹窗和退出登录，以及顶栏重排时操作文件面板。
- 首次联验中的跨页用例改为显式创建共享浏览器上下文。并行运行时两处页面等待超时，单独复验通过，最终在上述基线上串行重跑全部 13 项通过。
- `pnpm check:quality`、`git diff --check`、`openspec validate refine-background-pause-entry --strict` 及 `openspec validate --all --strict` 退出 0。

本次调整限于工作台入口和呈现，验证选取涉及这些交互的测试。未运行完整社区版测试集或真实手机读屏测试。
