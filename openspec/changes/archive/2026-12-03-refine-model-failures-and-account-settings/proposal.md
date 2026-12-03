## Why

MiniMax 拒绝鉴权时，私人对话将它和模型地址、请求参数问题都显示为“模型配置有误”。账号表单仍提供“模型”选项，绑定通用凭据还需要跨两个设置入口操作。

## What Changes

- 根据 DSH 对本轮模型调用的失败分类，在对话中给出对应的排查提示。
- 将账号、连接与通用密钥放在同一设置页。已有书签继续打开对应页签，模型配置统一从“模型”进入。

## Capabilities

### Modified Capabilities

- `model-provider-configuration`：对话能说明提供商拒绝请求的原因。
- `team-resource-provisioning`：所有者可在同一设置入口管理通用凭据和引用它的账号与连接。

## Impact

涉及 Node 内的 DSH 适配器、对话终态原因和工作台。沿用现有的模型配置、密钥保管、团队授权和用量回执。
