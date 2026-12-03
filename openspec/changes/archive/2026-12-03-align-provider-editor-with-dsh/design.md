## 决策与范围

2026-12-03，用户在此前确认提供商密钥在模型卡片录入、底层由 Teloa 保管，并支持 Bedrock AK/SK 与自定义鉴权请求头。本轮以三张截图补充「模型配置这里前端还是得参考着dsh的来」。

核对官方 DSH，`dsh-v0.2.3-alpha.3` 的添加面板有目录和自定义 API 两种模式。用户截图里的独立排序手柄、两列输入和嵌套模型目录对应 `dsh-v0.2.3-alpha.2`。新增入口使用现有 DSH 分段控件，行布局采用截图对应的实现，继续复用当前模型校验、能力字段、候选模型选择和重试编辑器。[新增提供商](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-settings-models/src/client/ModelsSection.tsx) · [模型行](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/client/ui-settings-models/src/client/ModelRow.tsx)

两种添加方式各自保留未提交的草稿，取消时一并丢弃。已有提供商在卡片内显示名称、标识与凭据状态。已保存的凭据仅展示掩码，Bedrock 和 Header 按 Teloa 实际鉴权方式展示。目录沿用平台的继承及覆盖语义，只有可继承的提供商显示恢复默认操作。
