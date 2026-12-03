# B6 辅助能力（B6-D02）

[B6 总览](../b6-model-integration.md) · [B4 资料检索](../b4-context/knowledge-retrieval.md) · [D3 语音和硬件设备](../../entrypoints/d3-voice-and-devices.md)

- **标题、下一步建议、记忆提炼、每日简报的文本汇总**由平台辅助客户端调用模型。可复用平台可达的主模型配置或选用轻量模型。失败时保留原消息、资料和任务。[调用身份、输入范围与记账](platform-auxiliary-calls.md)
- **视觉**按实际输入选择支持图像的模型。缺少相应能力时，告诉用户这次未能读取图片，可改用支持的模型或提供文字。
- **语音输入**沿用社区版内置入口，识别和播报各自配置。网页录音默认在本部署的 Teloa Node 上识别，模型未就绪时提示用户，可继续打字。只有用户明确选择第三方识别服务，才把录音发给所选服务。[D3 识别位置](../../entrypoints/d3-voice-and-devices.md#录音在哪里识别d3-d01)
- **嵌入模型**在平台本机运行。「模型」和「本地模型」设置管理同一个检索选择。本人确认后才能准备模型，下载来源、运行时和工件按固定清单核对。Qwen3 Embedding 0.6B 使用平台 CPU 的 ONNX 推理，EmbeddingGemma 2 使用平台回环地址上的 Ollama。选择已就绪模型后对工作空间内的检索生效，用户可切回仅用关键词。[资料范围和索引](../b4-context/knowledge-retrieval.md#平台本机嵌入检索)
