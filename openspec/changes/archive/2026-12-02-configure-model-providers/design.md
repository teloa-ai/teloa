## Context

在重构前的 `v0.2.31`（`b7ae7cce`），工作台的模型设置来自 `@deepseek-ai/dsh-client-ui-settings-models`。该插件分开写入路由设置和单项凭据。`packages/harness-dsh/src/credentials/provider.ts` 的 `TeloaCredentialProvider` 实现 DSH 的凭据接口并负责加密。现版模型由工作空间或团队账号引用，平台密钥库负责加密及授权。主模型由 Node 执行，辅助模型由平台调用。

## Goals / Non-Goals

目标是恢复先选提供商的配置方式，支持 API Key、AWS SigV4 和自定义鉴权 Header，并保持既有模型账号兼容。凭据仍在独立密钥页面录入和轮换。云账号登录、自动续签 STS 和修改 DSH 上游不在本次范围。

## Decisions

- 2026-12-02，用户在本次对话确认「把模型提供商配置单独拆出来，尽量复用原来的 DSH 插件，选了提供商再配对应的密钥，底层还是用 Teloa 自己的密钥存储。Bedrock 的 AK/SK 和自定义鉴权 Header 也一起支持。」工作台适配提供商配置入口，模型和授权仍属于原工作空间或团队。
- 单个账号绑定单个凭据 ID。一组 AWS 凭据或多个 Header 值共用密文与版本，整组轮换。Header 名、字段引用和鉴权方案可见，字段值只在请求时解析。AWS 与普通密钥用途分别校验。
- 复用固定版 DSH 原生 DeepSeek、pi-ai 的提供商目录和 Bedrock 签名调用。在平台辅助客户端使用同版目录和 AWS SDK，沿用既有用量与失败回执。普通环境变量密钥沿用 Node 专用语义。

## Risks / Trade-offs

Node 按实际驱动协商 `model-provider-auth-v1`。平台在受理、派发和发放私密输入时复核，对不兼容的配置返回既有的升级提示。原有路由仍可交付旧 Node。只向当前已授权 Node 交付选中账号的凭据。配置了鉴权的自定义网关拒绝重定向。临时凭据到期由用户在原引用上轮换。真实云账户的地区、权限与模型开通情况由部署方核验。
