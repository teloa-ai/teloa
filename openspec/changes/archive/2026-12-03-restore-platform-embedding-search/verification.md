# 验证记录

2026-12-03，在社区版工作台、隔离 PostgreSQL 和平台本机完成验证。旧模型配方取自重构前的 `61192a3b`。本轮集成的分支基线为 `7a1a46df`。

## 设置和资料检索

- `node --test tests/community/platform-embedding.test.mjs` 通过。在 Firefox 中从「模型」启用已就绪的 EmbeddingGemma 2，在「本地模型」看到同一选择并切回关键词。通过正式 HTTP 接口确认普通读取不会触发拉取，匿名与员工视角无法管理模型，错误的工件摘要、来源及未就绪选择均被拒绝。准备支持取消、重试与进度读取。
- 资料测试使用真实 PostgreSQL、团队授权、固定版本及本机 Ollama HTTP 测试服务。合成向量把「失火」匹配到「发现烈焰时疏散人员。」的原文。检查命中的版本、摘要及字符范围，撤权后查询为空。另一模型配置的向量无法参与当前排序。显式关键词模式、取消嵌入选择、模拟推理故障均保留原词查询。
- `node --test --test-concurrency=1 tests/community/material-keyword-index.test.mjs tests/community/retrieval-model-settings.test.mjs` 四项通过，包括资料权限刷新、关键词索引重建、模型下载二次确认以及默认模型表单保存后重新加载。改变选择框的待查看模型不会开始准备。早期并行浏览器回归遇到资料抽屉用例超时，更新共享控件基线后单独重跑和串行回归通过。
- `node --test --test-concurrency=2 tests/community/local-model-inventory.test.mjs tests/community/material-search-excerpts.test.mjs tests/community/model-provider-settings.test.mjs` 七项通过，覆盖 Node 切换、离线、分页、地址保存、命中片段回查，以及提供商和凭据配置回归。
- 发布构建的 Firefox 页面在 1440 像素浅色、960 像素深色和 390 像素浅色视口下检查了默认模型、本地 Ollama 和嵌入准备面板。两个桌面模型选择框并排，窄屏按单列排列且可点击高度为 44 像素。建议复选框宽 16 像素，设置内容均可在视口内显示。

## 模型运行时

- `pnpm --filter @teloa/platform test` 十二项通过，包括 Qwen 查询与资料前缀、输入张量、末位池化、批次顺序、CPU 会话选项和模型文件校验。损坏的测试文件未发布，重试成功后复用已校验文件。
- 调用平台的 `createRuntimeStage().install()` 按固定 npm 锁安装 ONNX Runtime 1.30.0，再由 `check()` 校验安装树。用最小 ONNX 计算图经过正式工作进程、分词器、CPU 前向、池化及进程通信，查询与资料各产生两条经 L2 归一化的 1024 维向量。
- 本轮未下载正式 Qwen 或 Gemma 权重。Ollama 测试服务返回受控向量以验证检索、权限及故障行为。上述结果不衡量正式模型的召回质量、速度或设备兼容性。

## 工程检查

社区版原生构建、平台与工作台类型检查均通过。`pnpm test:repo` 通过 25 项。`pnpm check:workbench-sources` 通过 53 项页面映射。`pnpm check:quality --base 7a1a46df` 验证变更格式与工程导入边界。OpenSpec 严格校验和归档同步检查单独执行。所有检查使用本地测试数据。
