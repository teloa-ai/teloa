## Context

此前归档 configure-model-providers 将密钥录入放在独立页面。上游最新公开发行 dsh-v0.2.3-alpha.3，提交 841f76d3，其 ModelsSection、ModelRow、ModelListEditor、RetryPolicyEditor 为本轮界面依据。运行组合沿用 Teloa 的固定版本。[上游源码](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-settings-models)

## Goals / Non-Goals

在模型页完成提供商配置和密钥管理，并让配置参与执行。平台维护权限、加密、额度和既有账号引用。

## Decisions

- 用户于 2026-12-03 确认「秘钥就不要放到密钥存储页面单独配了，当然后端的秘钥的存储还是按照teloa的来」，随后确认「包括里面详细的这些配置，都按照目前最新的dsh来」。这替代 2026-12-02 对录入位置的决定。
- 实现选择：按提供商组织多个模型，保留各模型的账号 ID。编辑保留已有密钥时不读取明文。更换或清除只影响正在编辑的提供商，原有共享凭据继续供其他绑定使用。
- 采用 DSH 的卡片、掩码、模型行与高级选项，保留 Teloa 的范围、定价、AWS 和自定义 Header。平台在一个事务内处理版本校验、目录写入和凭据变更。已有业务引用的模型移除时向用户说明占用。

- 2026-12-03 用户补充「还有对话框这里的模型选择这里也要对应的优化下」。参考同一发行的 `ui-model-selection`，保留 Teloa 的对话作用域、工作空间默认与并发版本。通过菜单中的开关控制已有智能体团队能力，既有会话默认沿用当前启用行为。[上游选择器](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-model-selection)

## Risks / Trade-offs

新版表单与固定执行器分别适配。私密输入按协商的版本交付，平台辅助调用遵循原有计费与不确定结果核对规则。
