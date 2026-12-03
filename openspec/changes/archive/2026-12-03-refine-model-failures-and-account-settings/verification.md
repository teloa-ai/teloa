# 验证记录

2026-12-03。在用户报告的安装中，将 08:53 的平台用量回执与该次 DSH 会话终态对应。请求的提供商为 `minimax-cn`，模型为 `MiniMax-M3`。平台记录了 `configuration-error`，DSH 记录了 HTTP 401、`AUTH` 和 `invalid api key`。已有回执足以定位拒绝鉴权，不能区分密钥所属站点、密钥失效或录入问题。

## 验收范围

- 通过真实 DSH 和回环 HTTP 服务核对 MiniMax 的 `/anthropic/v1/messages`、所选模型及合成密钥。验证正常流式回复，以及 401、403、404 和 400 对应的固定终态原因。平台继续接受原有的调用回执。
- 在 Firefox 中验证同一侧栏入口、旧密钥书签、方向键、浏览器后退、账号类型、团队凭据绑定和密钥使用位置。提供商保存后的列表读取可以人为延迟，用于核对旧配置的编辑按钮状态。
- 实际故障的确认只读取当次执行记录。验证期间对模型服务的请求使用本地测试端点及合成凭据。

## 检查环境

以 `f42580c3` 为基线建立独立检出，套用本次修改，按锁文件离线安装依赖。执行 `pnpm build:community-native` 及 `pnpm --filter @teloa/workbench typecheck` 均通过。Vite 报告了依赖注解和产物体积提示。

最初在共享工作区并行执行回归时，部分数据库与浏览器用例超时。保存后立即重开提供商的测试还暴露了列表刷新期间可编辑旧卡片的问题。修复后在 Firefox 中延迟列表响应，验证收到新版前禁用旧卡片，随后可再次打开已保存的凭据。

## 结果

- 在独立检出运行以下命令，25 项通过，失败和跳过均为 0。两个 Node 连接方向均验证提供商拒绝后返回 `model_auth_rejected`。Firefox 覆盖当前轮次、历史失败、账号与密钥的导航和团队实际绑定。

  ```sh
  node --test --test-concurrency=1 tests/community/conversation-turn-outcomes.test.mjs tests/community/credential-connections.test.mjs tests/community/model-backoff.test.mjs tests/community/model-provider-runtime.test.mjs tests/community/model-provider-settings.test.mjs tests/community/primary-model.test.mjs tests/community/team-market.test.mjs
  ```

- 归档后在独立检出和共享工作区运行 `pnpm check:quality --base HEAD`，均通过。
- `openspec validate refine-model-failures-and-account-settings --strict`、`openspec validate --all --strict` 和 `git diff --check` 通过。
