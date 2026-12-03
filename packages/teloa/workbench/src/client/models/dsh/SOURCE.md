# 上游来源

模型行、模型目录、密钥输入、折叠区域、重试编辑器、样式和对应基础控件取自 DeepSeek Harness 的 `dsh-v0.2.3-alpha.3`（`841f76d3c51966375ebed9b25512ebce4ac02079`）。保留原 MIT 许可证。工作台适配自身的 React 控件、搜索、鉴权、语言及协议验证。[模型设置](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-settings-models) · [基础控件](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-primitives)

提供商添加页签沿用上述发行的 `ModelsSection`。为对齐用户指定的界面，模型行、独立排序手柄、目录标题和相应文案还参考了 `dsh-v0.2.3-alpha.2`（`4b399c39a6d1479cd84ca591b4d7c88e24d38a96`）。模型行使用当前版本的字段校验和稳定行标识，以便排序后保留输入状态。[行布局与键盘排序](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/client/ui-settings-models/src/client/ModelRow.tsx)
