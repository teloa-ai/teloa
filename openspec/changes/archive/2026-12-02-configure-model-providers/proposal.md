## Why

现有模型账号用是否填写地址推断提供商，单个字符串无法表达 Bedrock 临时凭据或网关的多个鉴权 Header。维护模型的人需要先选提供商，再绑定适合该调用方式的凭据。

## What Changes

- 独立模型提供商设置，按提供商展示模型、协议、区域及匹配的凭据。
- 在现有 Teloa 密钥库增加 AWS 和 Header 字段组，共用现行加密、作用域、轮换和撤销流程。
- 接通 Node 的固定版 DSH 插件及平台辅助文本调用，保留既有账号、默认模型和授权引用。

## Capabilities

### New Capabilities

- `model-provider-configuration`：按提供商配置模型与鉴权并执行请求。

### Modified Capabilities

无。

## Impact

影响模型设置、模型账号协议、Node 私密输入、平台密钥库和辅助调用。数据库以向前迁移补充元数据。DSH 基线保持项目固定版本。
