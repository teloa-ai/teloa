# model-provider-configuration Specification

## Purpose

让所有者按模型提供商配置账号并绑定 Teloa 密钥库中的凭据，明确 API Key、Bedrock 签名和自定义鉴权请求头在 Node 与平台辅助调用中的使用方式。

## Requirements

### Requirement: 根据提供商配置模型账号

工作台 SHALL 允许所有者先选择提供商，再选择凭据和模型。模型账号 SHALL 保留工作空间或团队作用域，已有 DeepSeek 和 OpenAI 兼容账号继续可用。

#### Scenario: 配置 Amazon Bedrock

- **WHEN** 所有者选择 Amazon Bedrock
- **THEN** 表单请求区域和模型标识，提供作用域内的 AWS 凭据，密钥库支持 Access Key ID、Secret Access Key 和临时凭据的 Session Token。

#### Scenario: 配置自定义网关

- **WHEN** 所有者为自定义协议地址添加鉴权 Header
- **THEN** 账号设置保存请求头名称、可选前缀和凭据字段引用。平台拒绝重复的请求头名称和不存在的字段。

### Requirement: 使用 Teloa 密钥库保存和轮换凭据

平台 SHALL 加密保存密钥值，只向工作台返回元数据，在绑定和调用时核对凭据类型和作用域，并按版本整组轮换。

#### Scenario: 轮换临时凭据

- **WHEN** 所有者以当前版本轮换一组 AWS 凭据
- **THEN** 后续调用使用完整的新凭据，已绑定的账号继续使用同一引用。

#### Scenario: 防止跨用途使用凭据

- **WHEN** 调用方请求使用已撤销、类型不符或超出作用域的凭据
- **THEN** 平台拒绝使用该凭据。向已授权 Node 交付 Header 凭据时，只提供该模型实际引用的字段。

### Requirement: 使用所选提供商的鉴权方式调用模型

Node SHALL 使用项目固定版 DSH 的提供商实现，平台 SHALL 通过自己的辅助客户端调用。自定义网关的鉴权 Header SHALL 只发送至配置的端点。

#### Scenario: 使用旧版 Node

- **WHEN** 所选 Node 没有协商新增模型提供商能力
- **THEN** 平台拒绝向该 Node 派发依赖新提供商、协议或 Header 的调用及其凭据，提示更新 Node。原有 DeepSeek 和普通 OpenAI 兼容账号仍可使用。

#### Scenario: 签署 Bedrock 请求

- **WHEN** 经授权的调用使用 Bedrock 模型账号
- **THEN** 运行时使用指定区域和密钥对进行签名，在提供 Session Token 时将其用于请求。

#### Scenario: 发送自定义鉴权 Header

- **WHEN** 所有者为网关选择自定义 Header 鉴权
- **THEN** 调用方按映射构造请求头，移除 SDK 的默认鉴权头，并拒绝在重定向中转发凭据。
