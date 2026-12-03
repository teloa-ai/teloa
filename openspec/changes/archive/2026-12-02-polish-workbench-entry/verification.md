# 验证记录

2026-12-02，在本地使用真实平台、隔离的 PostgreSQL 测试库和浏览器验证，比较基线为 `2860dded`。

## 规范场景

- **草稿与登录**。Firefox 中从访客首页切换到“自动化”再返回，输入的多行草稿仍在。从附件、执行环境、继续工作或开始工作打开登录窗，按 Escape 会将焦点还给对应入口。认证前的接口请求只有 `/api/session`。输错密码后可以重试，成功登录后主聊保留原文，服务端消息记录仍为空。退出登录后访客输入框清空。
- **账号弹窗**。用 Firefox 和 WebKit 分别比较 1366 × 900 浅色、390 × 844 深色下的访客首页、登录窗和已登录首页。Firefox 另校验了深色系统下登录后指定浅色外观时，账号窗仍与工作台的表面色、文本色和字体一致。独立安装包的浏览器用例覆盖首次设密、展开初始化命令及后续登录。
- **输入工具**。Firefox 验证在 320、390 和 1366 像素宽时，执行环境与发送键可以共用一行，输入卡没有横向溢出。390 像素宽时，已登录首页输入卡在 Firefox 中由 196 像素降到 152 像素，WebKit 复测也为 152 像素。1366 像素桌面输入卡在 Firefox 中保持 116 像素高。

## 执行记录

- `pnpm build:community-native` 构建比较基线，`pnpm --filter @teloa/workbench build` 构建修改后的工作台，均通过。两个构建都报告已有的 Vite 分块大小提示。
- `pnpm --filter @teloa/workbench typecheck`、`pnpm check:quality` 和 `openspec validate polish-workbench-entry --strict` 均通过。
- 规范同步后，`openspec validate --all --strict` 通过，新增要求在主规范中出现一次，归档和使用说明里的五个本地文件链接均可解析。
- 归档后对共享工作区再跑质量检查，另行开发的模型供应商改动中有九个文件触发 Prettier 提示。取基线与本次 21 个文件在独立检出执行 `pnpm check:quality --base 2860dded`，格式和 ESLint 均通过。
- 下面七个测试文件合计 17 项通过，0 项跳过。访客入口测试在补充公共页面往返断言后另行复跑通过。

```sh
node --test --test-concurrency=2 \
  tests/community/workbench-entry-browser.test.mjs \
  tests/community/workbench-login.test.mjs \
  tests/community/work-home.test.mjs \
  tests/community/resource-drafts-browser.test.mjs \
  tests/community/conversation-environments-browser.test.mjs \
  tests/community/workbench-display.test.mjs \
  tests/community/workbench-shortcuts.test.mjs
```

本轮覆盖社区工作台相关回归。全量产品测试和远程部署未执行。
