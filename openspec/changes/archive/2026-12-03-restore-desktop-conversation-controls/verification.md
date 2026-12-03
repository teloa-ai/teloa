# Verification

于 2026-12-03 在 `codex/post-refactor-polish` 本地工作树验证，起点为 `86d58c77`。使用隔离的社区版工作空间、临时 PostgreSQL、配对 Node、真实 DSH 驱动及回环模型服务。

## 需求与实际操作

| 场景                 | 核验                                                                                                                                                                                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面输入区           | 在私人主聊切换模型，实际执行文件读取，核对两次模型请求的型号；另一对话仍使用工作空间默认。切换期间的旧修订写入被拒绝。点击语音、模型、上下文、消息保存、交给员工和侧聊入口，检查弹窗打开、关闭及草稿恢复。                                                                                                  |
| dsh-context          | 比对交付的浏览器脚本、许可证与 `dsh-context@0.65.0` 原版，全量字节一致。真实 DSH 会话产生一轮、两步、54 个 token。点击底栏及使用 `/context` 打开原版查看器，展开系统提示词、工具参数 `file_path` 和工具返回原文，再打开插件设置并切换到空对话。匿名及员工视角均无法获取私人原文，面板打开前不请求完整数据。 |
| 团队、市场、发布记录 | 从左栏进入团队，切换业务数据、看板、数据来源并打开看板。市场验证分类、我的应用与技能、创建菜单、文件导入和目录返回。发布记录验证刷新、发布目标与状态筛选、发布规则展开及返回。用合成材料验证查看、发布、撤回和回到来源文件。                                                                                |
| 窄屏及入口           | 先在 1800 和 1366 像素桌面实际浏览，再在 390 和 320 像素检查相同页面。四组记录均无页面级横向溢出、容器主机名或未处理的浏览器脚本错误。320 像素下模型入口缩成图标，语音和发送同排；访客点语音可打开账号对话框并保留草稿。Android API 35 模拟器的 Chrome 实测录入、取消及恢复编辑。                           |

## 工程验证

- `pnpm build:community-native`、`pnpm typecheck` 及 `pnpm test:repo`。仓库测试共 25 项。Vite 构建有依赖注解和产物体积提示。
- `tests/community/composer-inspection.test.mjs` 覆盖原版发行物校验、浏览器交互、模型设置和实际 Node 到工作台的数据路径。`tests/community/workbench-entry-browser.test.mjs` 覆盖访客登录。
- `tests/community/web-voice-browser.test.mjs` 的 Android Chrome 用例在临时模拟器上通过，使用合成录音；模型和身份验证均使用本地测试数据。

以下两组回归分别为 35 项和 3 项，全部通过。另有 1 项 Android Chrome 语音测试通过。三项独立浏览器流程还从消息创建任务、打开执行小组、切换私人助手模式并重新连接 Node。首轮并行运行在快速关闭文件读取后报告了未关闭的句柄。发送预览响应现在对已断开的连接和写出响应头失败均主动释放文件流，专门的回归用例覆盖这两个时机。

```sh
node --test --test-concurrency=2 tests/community/{primary-model,workbench-page-details-browser,artifact-publications-browser,artifact-publications,conversation-environments-browser,team-directory,composer-inspection,workbench-entry-browser,node-protocol-versions,market-directory-navigation,dashboard-layout,message-materials,group-composer-tools}.test.mjs
node --test --test-concurrency=1 --test-name-pattern='Firefox|original employee title bar' tests/community/{private-conversation-mode,dialogue-assignments,execution-team-browser}.test.mjs
```

分支质量检查 `pnpm check:quality --base 86d58c77` 通过。活动变更的 `openspec validate restore-desktop-conversation-controls --strict` 以及 `openspec validate --all --strict` 均通过。归档后再次执行全量严格校验，12 项通过。

## 适用范围

完整面板面向当前用户自己的私人主聊；原文只在打开查看器时从保存该执行的 Node 获取。单次原文读取上限为 32 MiB，旧协议节点或离线节点显示对应状态。模型推理使用可复现的回环响应，未使用付费服务或现场录音。本次不涉及线上部署。
