# S06 检索模型设置

正式工作台的「设置 → 模型 → 检索模型」说明该发行版使用关键词检索，点击「资料库」可查看和管理资料。打开设置、刷新和跳转均无需连接模型服务。增强功能的启用条件见 [B4 资料检索](../../../../../docs/architecture/core/b4-context/knowledge-retrieval.md)。

从 `61192a3b` 的 `LocalRetrievalSettings.tsx`、`LocalRetrievalModelPanel.tsx` 和可见时轮询逻辑迁入了两种提供方的界面、下载详情、容量与文件清单、来源选择、进度、取消和失败提示。设置页只在取得已启用提供方的状态后加载准备面板。准备操作重新读取用户确认的模型版本、配置、文件和可选来源。用户切换环境或关闭页面时会撤销未送出的请求。

## 桌面与窄屏

在原工作台与独立 React 工作台分别使用同一份虚构模型清单，打开下载详情并选择镜像。下表是 Firefox 中实际的面板截图。

| 窗口 | 原工作台                                                            | 迁入后                                                             | 面板尺寸   |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------- |
| 桌面 | [原图](skeleton-screens/original-retrieval-preparation-desktop.png) | [现图](skeleton-screens/current-retrieval-preparation-desktop.png) | 650 × 778  |
| 手机 | [原图](skeleton-screens/original-retrieval-preparation-narrow.png)  | [现图](skeleton-screens/current-retrieval-preparation-narrow.png)  | 390 × 1088 |

## 操作回执

- 通过正式平台登录后刷新模型设置，点击「资料库」进入资料页。浏览器未向外部地址发请求，也未加载准备面板。
- 在合成提供方上测试首次读取失败后重试、确认标题获焦、选择镜像、查看原文件详情、下载进度和取消。另一个标签页改变模型配置后，确认原清单产生零次准备操作。刷新取得新清单后，用户确认产生一次准备操作，使用本次选择的来源。
- 切换到 Ollama 提供方能查看运行时版本要求；准备好的模型可以手动选用。确认期间改选执行环境，迟到的读取回执在原环境和新环境均产生零次准备操作。
- 准备、取消和选择通过测试提供方记录，未下载权重。生产环境中的模型下载、推理和向量召回继续按 B4 的实施条件处理。

[Firefox 回归及正式入口](../../../../../tests/community/retrieval-model-settings.test.mjs) · [关键词检索与撤权](keyword-index.md)
