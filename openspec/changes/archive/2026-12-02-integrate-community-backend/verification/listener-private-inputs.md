# 只有平台可连接私人助手 Node 时的模型和上下文

2026-11-24。在没有平台回连地址的 Node 上打开私人主聊，选择平台保管凭据的模型。修正前，提交消息返回 HTTP 409。现有账号、凭据、对话和侧聊授权共用同一份执行检查，两种连接方向都能取得为本轮临时接收密钥加密的输入。超出控制消息上限的密文经已配对 Node 的 HTTP 地址交付。[凭据使用范围](../../../../../docs/architecture/foundation/a2-teloa-node/access-and-credentials.md#凭据来源与使用node-d06) · [执行授权](../../../../../packages/teloa/platform/src/domains/executions/personal-input.ts)

- 用固定版 DSH 在 Node 主动和平台主动两种连接方向访问合成模型服务。模型服务分别核对平台托管的合成密钥与 Node 端环境变量。首个请求执行期间更改默认账号，已有执行使用原账号，后续执行使用新账号。两种连接方向都核对了服务回执和用量记录。
- 使用合成驱动检查受领的内容。私人主聊收到显式保存的私人记忆。侧聊收到所选原文片段和自己的问题，工具与主聊记忆未进入该轮。平台向监听端交付的正文均为加密封装，其中一次超过 64 KiB。缺少签名的请求返回 403，已用完的地址返回 404。完成侧聊后再读取主聊历史，未主动带回的答复留在侧聊。
- 模型选择、读写范围、记忆授权、无工具侧聊、分块恢复和 TLS 的七个文件合跑 16 项通过。随后将固定 DSH 的账号切换用例扩展至两种连接方向，模型测试文件 5/5 通过。所有模型供应商回包均为合成数据。[模型与凭据用例](../../../../../tests/community/primary-model.test.mjs) · [侧聊原环境](../../../../../tests/community/employee-side-chat.test.mjs) · [群消息选段](../../../../../tests/community/group-side-chat.test.mjs)

## 监听连接就绪与环境资料登记

2026-11-30，Ubuntu 候选 `7ca3ab0e` 的整轮第 286 项首次提交主聊返回 HTTP 409，当时的断言没有记录错误码。旧用例只等待 Node 的就绪回调。平台处理环境资料时还要保存默认目录，握手成功与平台登记完成之间有一个间隔。

复验时人为暂扣真实 Node 的环境资料，从 `/api/nodes` 确认连接已经在线。此时提交返回 `environment_profile_pending`。待平台读到原 Node 的资料后，用同一请求号提交成功，主聊只保留一条提问，仍通过已配对监听端交付密文。侧聊只收到所选片段和自己的问题。此次只调整验收步骤，保留原 409 日志。macOS 和独立 Ubuntu arm64 串行运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/primary-model.test.mjs`，各通过 5/5，耗时约 43 秒和 40 秒。[受控就绪与原请求复验](../../../../../tests/community/primary-model.test.mjs)
