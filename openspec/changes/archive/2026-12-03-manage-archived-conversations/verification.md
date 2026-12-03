# 归档对话管理验收

2026-12-03 在 `codex/post-refactor-polish` 工作树验证，最终质量检查的比较基线为 `0fcb3149`。平台测试创建临时数据库、工作区与合成会话，浏览器使用两次独立登录。

## 需求与证据

| 需求             | 实际核验                                                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 归档、撤销和恢复 | Firefox 在 1366 像素宽的目录点击归档，模拟已受理但回执丢失，重试沿用原请求。浮动通知可撤销和关闭。已归档行和工作行等高，点标题可读历史，恢复后继续交谈。在 390 像素宽的页面通过触控菜单进入删除确认并取消。 |
| 确认删除         | 取消时保留原对话。确认后两次登录都清除打开的历史，刷新旧地址显示「这段对话已不可用」。模拟删除回执丢失后，第二次确认取回同一请求的结果。                                                                    |
| 权限和并发       | 活动会话、过期版本及员工视角无法删除。并发恢复和删除只有一项成功。删除后旧消息、会话管理、上下文、订阅和会话用量接口拒绝读取，重复旧的重命名也无法取回标题。                                                |
| 独立业务记录     | 真实保存一份消息资料并从消息创建任务。删除后可以读取任务和固定资料版本，任务的原文定位已清除，资料的原消息入口返回 404。模型请求的计费金额在删除前后相同。                                                  |
| 模型调用入口     | 工作目录底部移除入口。Firefox 从「会话选项」打开记录并查看逐次调用、辅助用途及重试，可关闭后返回对话。                                                                                                      |

## 命令

- `pnpm --filter @teloa/protocol build`、`pnpm --filter @teloa/platform build`、`pnpm --filter @teloa/workbench typecheck` 和 `pnpm --filter @teloa/workbench build` 均成功。Vite 报告部分分块超过 500 kB，Rollup 提示忽略依赖中的注释。
- `node --test --test-concurrency=1 tests/community/conversation-management.test.mjs` 通过 2 项，覆盖上表的删除、保留数据及两次登录的交互。
- `node --test --test-concurrency=1 tests/community/{message-materials,composer-inspection}.test.mjs` 通过 7 项。首次回归发现菜单拦截旧命令 `/保存资料`，修复后从输入、选择原文到保存固定版本均通过。
- `node --test --test-concurrency=1 tests/community/{auxiliary-browser,conversation-directory,model-receipts,reply-history,side-chats}.test.mjs` 通过 15 项，涵盖检索与切换、辅助模型用量、调用重试、分支、置顶和侧聊。
- `pnpm test:repo` 通过 25 项。
- `pnpm check:quality --base 0fcb3149` 通过，共检查 38 个改动文件。归档后重新执行 OpenSpec 全量严格校验，13 项全部通过。
- `openspec validate manage-archived-conversations --strict`、`openspec validate --all --strict` 和 `git diff --check` 均通过，4 个新增文档章节链接可正确定位。

本次按影响范围选择社区验收用例，未运行完整社区分片、发行部署和恢复演练。
