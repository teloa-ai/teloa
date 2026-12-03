# 验证记录

2026-12-03。界面对照官方发布 `dsh-v0.2.3-alpha.3`（上游提交 `841f76d3`）；Node 测试使用仓库固定的 DSH 组合。

| 验证范围           | 执行与结果                                                                                                                                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 构建及类型         | `pnpm build:community-native`、`pnpm --filter @teloa/workbench typecheck` 通过。                                                                                                                                                                                                       |
| 提供商配置         | `node --test tests/community/model-provider-settings.test.mjs` 以 PostgreSQL 和 Firefox 验证同页录入与取消清除、DeepSeek 目录能力、重试模式、Bedrock 整组凭据和多个 Header。并验证密文隔离、旧共享密钥独立、稳定账号 ID、版本冲突、事务回滚与已绑定端点的发现权限。                    |
| 执行               | `node --test tests/community/model-provider-runtime.test.mjs` 在回环服务上核对真实 DSH 网关请求及重定向拒绝、Bedrock 签名、DeepSeek 的端点、推理强度及输出上限，另核对 Gemini 平台请求及响应。                                                                                         |
| 对话菜单与首次配置 | `node --test tests/community/composer-inspection.test.mjs tests/community/resource-drafts-browser.test.mjs` 使用 Firefox、平台与 Node。选择模型、更改推理等级、关闭协作后发送，断言实际请求上的模型 ID、推理强度与工具列表。也覆盖工作空间默认、会话隔离、冲突与首次配置后的团队起草。 |
| 原有用途           | `node --test --test-concurrency=2 tests/community/{auxiliary-model,primary-model,model-backoff,model-receipts}.test.mjs` 共 10 项通过，覆盖个人与员工主模型、限流退避、私密输入和调用回执。                                                                                            |
| 仓库检查           | `pnpm test:repo`、`pnpm check:quality --base 516312dc`、`openspec validate --all --strict` 通过。                                                                                                                                                                                      |

回环服务只接收测试凭据。未连接外部付费模型账号。浏览器验收包含浅色与深色设置和窄屏对话。

接入同分支的对话统计变更 `de5ff81f` 后，重新构建并运行工作台类型检查、`pnpm check:quality --base de5ff81f`、25 项仓库测试和归档后的严格规范校验，均通过。按单文件并发重新运行上述四个提供商、输入框和开箱测试文件，15 项均通过，包括当前统计面板、旧版 Node 与模型菜单的共存；此前并行运行曾在窄屏统计计数的等待处超时。测试凭据下的私聊请求实际携带 `reasoning_effort`，关闭协作后该请求的工具列表排除了 `spawn_teammate` 和 `team_task_create`。
