# 会话视图验收

2026-12-03 在 `codex/post-refactor-polish` 本地工作树验证。比较起点为 `516312dc`。浏览器连接隔离的社区版工作空间、临时 PostgreSQL 和配对的个人 Node。DSH 实际运行两轮对话，回环模型提供可核对的用量，第一轮执行本地文件读取。

## 桌面交互

| 入口       | 核对内容                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 轨迹       | 在 1540 × 970 的 Firefox 中打开原生时间线，搜索测试文件名，打开和关闭记录详情。另用带嵌套工具行的夹具检查子调用的折叠、键盘展开与搜索。                                                    |
| 统计       | 按轮展开步骤和工具，核对真实的 `read` 调用。切换合计行、事件行、上下文增量及最新或累计口径。输入框保留草稿，开关位于输入框上方。                                                           |
| 轮次导航   | 相邻标记有独立点击区域。悬停预览第一轮问答，从长回复底部点击回到第一轮，键盘聚焦第二轮显示对应问题。                                                                                       |
| 三个指标   | 独立打开和关闭三个弹层。第一轮有两步、54 个 token，其中未缓存输入 32、缓存读取 16、输出 6。检查模型耗时及上下文组成。只看底栏和弹层未发起原文读取。                                        |
| 完整上下文 | 点击独立图标「查看完整上下文」以及使用 `/context` 打开同一面板。按钮用图标，悬停提示、命令菜单、面板和显示设置以功能命名。可以检查系统提示、工具定义、发送的用户消息、工具参数和完整结果。 |
| 对话切换   | 空对话显示空态。切换会话后观察视图释放前一会话的记录，返回对话保留未发送草稿。                                                                                                             |

## 窄屏和读取边界

- 桌面验证后切换到 390 和 320 像素宽度。手机轮次选择支持定位；统计表在自身容器中横向滚动。检查原生面板及三个指标弹层的可见边界、语音和发送的位置。
- 模拟一次 `context_busy`，确认恢复后弹窗可以装载原版内容。真实快速切换也曾触发该响应。读取在组件离开时取消，重试次数受限。
- 检查未登录和员工视角对新增接口分别返回 401、403。协议 23 的配对节点收到原有摘要请求，不能读取新版事件视图。协议 24 从当前本人对话绑定的原始会话读取。
- 原始快照沿用单次 32 MiB 限制。用量分项依赖节点保存的 DSH 投影，缺失时界面显示对应状态。模型使用回环服务。

## 来源和工程检查

- 比对统计插件发布文件的 SHA-256，并核对 `dsh-context@0.65.0` 的原版脚本及许可证。上游版本、提交和许可证见 [第三方组件说明](../../../../THIRD_PARTY_NOTICES.md)。
- 使用项目固定的 DSH 源码再次运行 `node scripts/architecture/build-conversation-projection.mjs <dsh-checkout>`，浏览器事件投影文件 SHA-256 前后一致。
- `pnpm test:repo` 通过 25 项。运行 `workbench-source-inventory.mjs --dsh <dsh-checkout>` 核对 53 个界面条目，全部有目标文件。
- `pnpm build:community-native` 和 `pnpm typecheck` 通过，构建产物包含两个原版浏览器插件。
- `node --test --test-concurrency=1 tests/community/composer-inspection.test.mjs tests/community/workbench-display.test.mjs tests/community/node-protocol-versions.test.mjs` 通过 18 项。浏览器同时检查桌面和窄屏的工作台外观、字体、登录态以及配对 Node 的会话。
- `node --test tests/community/trajectory-views.test.mjs` 通过 2 项，在桌面和窄屏检查子调用折叠和展开、较早记录装载、搜索和详情撤回。
- 最新文案和界面合并后重跑 `node --test --test-concurrency=1 tests/community/composer-inspection.test.mjs tests/community/trajectory-views.test.mjs`，6 项通过。对完整上下文面板、显示设置和命令菜单增加可见文本断言，同时核对图标的读屏名称和提示。
- `pnpm check:quality --base 516312dc`、`git diff --check` 和活动变更的 OpenSpec 严格校验通过。
- 归档并同步主规范后，`openspec validate workbench-page-parity --strict` 和 `openspec validate --all --strict` 均通过，后者共 12 项。分支质量检查覆盖 65 个变更文件。
