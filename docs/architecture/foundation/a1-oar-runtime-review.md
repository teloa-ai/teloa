# OAR 运行时适配调研

[A1 引擎设计](a1-execution-engine.md) · [Teloa 执行接口](a1-execution-contract.md) · [B8 回归设计](../core/b8-evaluation/regression-checks.md)

## 首版决定（A1-D07）

2026-11-19 用户确认首版不引入 OAR。Teloa Node 继续通过 `harness-dsh` 直接接入 DSH。首版只支持这一种引擎，现有适配边界可以承接引擎差异，也便于验证 Teloa 自己的插件装配和工具审批。以后有其他引擎的明确需求时再评估 OAR。[确认记录](../../../openspec/changes/define-project-structure/design.md#决策记录)

以下调研基于 2026-11-18 静态核对的 OAR（Open Agent Runtime）发布版 `v0.118.0`。它用统一的会话接口驱动 DSH、Claude Code、Codex 等引擎。事件回放和离线测试可供实施时参考。[上游发行版](https://github.com/botiverse/oar/releases/tag/v0.118.0) · [支持的引擎](https://github.com/botiverse/oar/blob/v0.118.0/README.md#supported-runtimes)

## 当前适配条件

- **版本。** OAR 的 DSH 适配器启动前检查版本，最低为 `0.2.1-rc.5`。Teloa 固定在 `0.2.1-rc.2`，按此规则会被拒绝。OAR 包本身要求 Node.js 24 或更新版本，Teloa 根包目前也支持 Node.js 22.19 起的 22 系列。[版本检查源码](https://github.com/botiverse/oar/blob/v0.118.0/packages/oar/src/runtimes/dsh/version.ts) · [OAR 包声明](https://github.com/botiverse/oar/blob/v0.118.0/packages/oar/package.json) · [Teloa 引擎基线](../../../config/dsh-baseline.json) · [Teloa 包声明](../../../package.json)
- **装配和审批。** OAR 每个会话启动一个 DSH 进程，用 `acp` 配置关闭 ACP 协议插件并注入自己的桥接插件。适配器拒绝传入任意启动参数。宿主未指定时使用 `danger-full-access` 权限模式，原生需要批准的动作会被拒绝。Teloa 有自己的 Cordis 装配、平台工具和执行前审批。即使版本对齐，也需要验证一次需批准的调用能在产生外部效果前等待，并按平台决定继续或拒绝。[启动源码](https://github.com/botiverse/oar/blob/v0.118.0/packages/oar/src/runtimes/dsh/launch.ts) · [会话选项](https://github.com/botiverse/oar/blob/v0.118.0/docs/runtimes/dsh.md#session-options) · [Teloa 装配](../../../packages/bundle/cordis.patch.yml) · [B2 工具审批](../core/b2-authorization/tool-approval.md)

## 哪些值得用

**Node 内的事件转换。** OAR 区分“取消请求已送达”和“引擎已确认停止”，也区分流式文字和最终消息。可参考它的回放样例，将一段固定的 DSH 原始事件交给 `harness-dsh`，检查工作台是否重复显示文字、是否过早报告成功。平台继续按执行号和可见范围展示结果。[DSH 事件映射](https://github.com/botiverse/oar/blob/v0.118.0/docs/runtimes/dsh.md#oar-mapping) · [上游回放样例](https://github.com/botiverse/oar/blob/v0.118.0/tests/dsh/projection.test.ts)

**B8 的离线检查。** 上游公开导出 `@botiverse/oar/testing` 的 `scriptedRuntime`，用脚本产生对话、工具回执、中断或进程退出，无需模型账号。它输出 OAR 的会话事件。若以后试用 OAR，可直接作为测试依赖。当前可借鉴其分层，在 Teloa 执行接口上核对行为，用安全运营案例评估告警证据与研判质量。[测试入口](https://github.com/botiverse/oar/blob/v0.118.0/packages/oar/src/testing/index.ts) · [脚本能力](https://github.com/botiverse/oar/blob/v0.118.0/packages/oar/src/testing/scripted-runtime.ts) · [跨引擎测试分层](https://github.com/botiverse/oar/blob/v0.118.0/sea-trial/README.md)

**后续多引擎。** 若以后明确接第二种引擎，OAR 可作为 Teloa Node 内部驱动会话的候选。优先用一次需审批的工具调用和一次断线后的原执行核对来验证可行性。节点配对与重连、凭据、业务状态和验收仍按 Teloa 契约处理。[Node 协议](a2-teloa-node/node-protocol.md) · [B3 执行与恢复](../core/b3-execution/recovery-and-retries.md)

OAR 代码采用 Apache-2.0。后续若分发复用代码，需保留许可证与适用的归属声明，并标明修改过的文件。本轮证据来自发布源码与上游测试定义，Teloa 的实际兼容性留待接入时验证。[上游许可证](https://github.com/botiverse/oar/blob/v0.118.0/LICENSE)
