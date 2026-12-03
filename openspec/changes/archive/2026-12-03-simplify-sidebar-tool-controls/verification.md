# 右栏开始页与终端工具栏验证

2026-12-03 在 `codex/post-refactor-polish` 上验证，改动基线为 `ec2779b5`。

## 交互验收

- **开始页**。Firefox 在 1500 × 960 和 390 × 844 视口均显示四个工具，卡片对齐且保留左右留白。「更多工具」已移除，只有终端入口省略快捷键文字。使用 Shell 选择器实际启动终端，通过平台记录核对所选 Shell 和配对 Node。键盘打开终端、打开网页及关闭标签仍可用。
- **终端工具栏**。短目录名居左，「问一下」居右。点按或 Tab 聚焦目录可查看当前终端的实际环境与完整起始路径，Esc 可关闭详情。两种宽度下没有重叠，窄屏弹层在视口内。另在桌面切换浅色和深色主题，检查实际前景色和截屏。
- **终端操作**。在真实 PTY 中输出测试文字，分别通过当前画面选段和鼠标双击选词打开「问一下」，核对选中的文字。模拟输入回执丢失，切换对话所选环境后重连，查验原环境和完整起始目录，并在原目录收到新输入产生的文件。
- **源码归属**。`packages/teloa/workbench/src/client/files/sidebar/tools.ts` 声明工作台内置工具。`files/FilesBody.tsx`、`terminals/TerminalBody.tsx` 和 `files/sidebar/browser/BrowserBody.tsx` 展示文件、终端和网页，`diagnostics/SidebarDiagnostics.tsx` 读取当前会话的原生及平台事件。DSH 对应来源见 `config/workbench-dsh-sources.json` 与 `docs/architecture/entrypoints/workbench-migration/dsh-sources.md`。

## 工程检查

- `node --test tests/community/working-files-browser.test.mjs` 通过 4 项，含文件预览、全屏还原、目录共享、注册生命周期和工具入口。设置 `TELOA_UI_EVIDENCE` 可复现截图。
- `node --test --test-concurrency=2 tests/community/{interactive-terminal-browser,workbench-shortcuts,conversation-environments-browser}.test.mjs` 通过 9 项。首次运行发现一处重连断言仍从常驻文字读取完整路径，已改为实际打开目录详情，并保留对原 PTY 写入结果的核对。
- 补充双击选词及主题断言后，单跑 `interactive-terminal-browser.test.mjs` 通过 2 项，`working-files-browser.test.mjs` 的 `sidebar tools start` 用例通过。以上共覆盖 13 个不同用例。
- `pnpm --filter @teloa/workbench typecheck`、`pnpm --filter @teloa/workbench build`、`pnpm test:repo`（25 项）通过。构建仍有 Vite 分块体积和 Zod 注释提示。
- `pnpm check:workbench-sources --dsh <DSH 工作副本>` 通过，核实固定版本的上游源文件。
- `pnpm check:quality --base ec2779b5`、`git diff --check` 和 `openspec validate simplify-sidebar-tool-controls --strict` 通过。
- `openspec archive simplify-sidebar-tool-controls --yes` 同步一项正式需求。`openspec validate --all --strict` 在归档前通过 14 项，归档后通过 13 项。

本轮使用本地配对 Node、真实终端及 Firefox 视口测试。窄屏验证使用浏览器模拟；本次只改工作台展示，没有运行全量社区发行或部署验收。
