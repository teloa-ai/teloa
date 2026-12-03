# 模型提供商配置验证

2026-12-02。在 `codex/post-refactor-polish` 验证，交付比较基线为同分支的 `35c30783`。DSH 保持项目的 `0.2.1-rc.2` 固定版本。

## 需求与证据

| 需求           | 实际核对                                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按提供商配置   | Firefox 从「模型」进入独立提供商页，分别为 Bedrock 和自定义网关创建凭据。返回后原范围、模型标识和名称保留，新凭据已选中。账号接口只接收引用。首次设置默认模型、创建团队和通用账号的原有入口另有回归覆盖。 |
| 加密和隔离     | 使用一次性 PostgreSQL 实例核对密文、列表、工作空间与团队绑定、类型不匹配、字段缺失、重复 Header 及保留 Header。普通账号不能绑定或读取 AWS 凭据。Node 只收到引用到的 Header 字段。                         |
| 新旧 Node 能力 | 使用真实 WebSocket 配对及签名私密输入。缺少 `model-provider-auth-v1` 的节点在消息受理前返回 409。支持该能力的节点可领取成组凭据，重连降级后同一执行的领取请求也返回 409。旧版单 Key 路由有独立回归覆盖。  |
| 轮换与撤销     | 两个请求使用同一版本并发轮换，一个成功、一个返回 409。原账号能读到新 AK/SK，旧的 Session Token 随整组替换清除。撤销后拒绝解密，模型选择标为不可用。                                                       |
| DSH 和平台调用 | 实际运行固定 DSH 流式调用，自定义网关收到两项鉴权头，运行补丁中查不到密钥。Messages 和 Responses 的定向测试覆盖重定向阻断。平台辅助客户端也通过回环网关验证协议、响应、用量和重定向。                     |
| Bedrock        | 在 AWS SDK 完成签名后截获请求。真实 DSH 使用指定区域向未列入目录的推理配置 ARN 发起 ConverseStream，平台使用 Converse。核对 SigV4 凭据范围、区域，以及临时和长期凭据的 Token 行为。                       |

## 验证命令

- `pnpm --filter @teloa/platform... --filter @teloa/node... --filter @teloa/workbench... build`，通过。Vite 输出已有的分块体积与依赖注解提示。
- `pnpm --filter @teloa/protocol --filter @teloa/workbench --filter @teloa/node-dsh-adapter --filter @teloa/node --filter @teloa/platform typecheck`，通过。协议包类型同时由上述编译核验。
- `node --test --test-concurrency=1 tests/community/model-provider-settings.test.mjs tests/community/model-provider-runtime.test.mjs tests/community/primary-model.test.mjs tests/community/team-model.test.mjs tests/community/auxiliary-model.test.mjs tests/community/credential-connections.test.mjs`，18 项全部通过，覆盖新旧 Node、签名、三种网关协议、凭据隔离、Firefox 表单，以及个人、团队和平台辅助模型。
- `node --test tests/community/node-protocol-versions.test.mjs packages/teloa/sdk/tests/*.test.mjs`，12 项通过。
- `node --test --test-concurrency=2 tests/community/model-provider-runtime.test.mjs tests/community/model-provider-settings.test.mjs tests/community/resource-drafts-browser.test.mjs tests/community/team-market.test.mjs`，当次 11 项通过，包括 5 项首次配置、市场与通用账号回归。后续补充的 DSH 重定向覆盖单独复验。
- `pnpm test:repo`，25 项通过。归档后 `pnpm check:quality --base 35c30783` 通过，`openspec validate --all --strict` 的 12 项全部通过。检查本次变更的 12 份 Markdown，227 个相对文件链接均可解析。

## 验证范围

并行集成测试时，辅助模型丢失响应、Node 主动连接和 Firefox 配置曾超过各自的时间限制。随后关闭用例文件间并行，原有 17 项全部通过。加入新旧 Node 协商断言后，最终 18 项全部通过。

使用合成凭据、回环模型服务和临时 PostgreSQL。Bedrock 在真实 SDK 签名之后由测试传输层接管，未向 AWS 发送推理请求。实际账户的 IAM 权限、模型开通和计费仍取决于部署环境。本轮未运行全量社区测试，未推送或部署。
