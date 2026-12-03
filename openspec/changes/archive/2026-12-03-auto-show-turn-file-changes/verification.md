# 验证记录

2026-12-03，在包含输入框命令与文件引用提交 `afd6c40b` 的分支上验证。实际 DSH 驱动使用项目锁定的版本，模型由本机测试 HTTP 服务提供，平台连接一次性 PostgreSQL。

## 用户可见的行为

- Firefox 从标准私人对话直接发送消息。纯文字回复没有改动卡片，有改动的回复自动显示一张卡片。390 像素宽度下卡片在视口内。
- 历史页面刷新后自动恢复可用的清单。打开文件前没有读取逐行正文，点第二个文件会选中对应路径。随后改变工作区文件，仍可读回原轮开始和结束时的内容。
- 使用错误回复号或员工身份读取会被拒绝。原节点离线后刷新，正文可读，卡片消失。工作区改动超过留存期限后节点移除对照，连续 20 个空轮次也不会挤掉非空对照。
- 协议版本 1 的节点可以完成普通消息。旧客户端显式开启的请求和新客户端的普通请求分别按原输入回执重试。

## 检查

- `pnpm --filter @teloa/platform... --filter @teloa/node... --filter @teloa/node-dsh-adapter... --filter @teloa/workbench... build`、`pnpm --filter @teloa/workbench typecheck` 通过。
- `node --test --test-concurrency=2 tests/community/personal-environment-tools.test.mjs tests/community/file-change-review.test.mjs tests/community/node-protocol-versions.test.mjs tests/community/composer-triggers.test.mjs` 全部 16 项通过，含真实 DSH、Firefox、旧节点和输入框命令。
- 在临时 PostgreSQL 对迁移 175 调用生产 `migrate`。旧指令显式开启、缺少选项和没有指令的三条记录，回填结果依次为 `true/false/false`。重复执行通过。
- 对照 `config/workbench-dsh-sources.json`、生产构建的 `.teloa-inputs.json` 及原 DSH 源码，确认 `ui-deliverables` 的 7 个映射均已进入工作台构建。全局来源盘点 `node scripts/architecture/workbench-source-inventory.mjs --row C05` 在分支基线和本次构建都因输入框引用包 `packages/context/file-reference` 未被盘点脚本识别而退出。
- `pnpm check:quality --base afd6c40b`、`git diff --check`、`openspec validate auto-show-turn-file-changes --strict` 和 `openspec validate --all --strict` 通过。
