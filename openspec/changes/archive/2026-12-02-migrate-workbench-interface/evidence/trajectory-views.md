# 固定版 DSH 轨迹视图

迁入 DSH `0.2.1-rc.2` 的轨迹工具栏、时间线、事件表、详情、过滤与按可视范围渲染的长列表。工作台组件接收已经获准展示的轮次、记录及请求信息。取更早的记录、加载图片分别由调用方提供。切换执行编号会重新建立页面状态。DSH 插件注册与原生会话的读取留在 Node；当前发行入口仍显示平台已同步的执行摘要。完整面板与 `dsh-context` 的跨端接入沿用 B7 的安排。[固定上游源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-trajectory/src/client) · [独立工作台组件](../../../../../packages/teloa/workbench/src/client/conversation/trajectory/) · [观察范围](../../../../../docs/architecture/core/b7-observability/agent-observability.md)

## 2026-11-24 验收

- 从固定提交检出原 `TrajectoryView`、布局代码及 UI 基础组件。原版用合成会话事件，迁入版用同一组事件在该版本中生成的轮次、请求和记录。中文浅色下，正常与空记录两种状态在 1366 和 390 像素宽视口的 620 像素高内容区域中逐像素一致。
- Firefox 按「加载更早的历史」取回一批，切换耗时、查找工具结果、展开事件详情、折叠再展开调用。查看中的资料更正后，用旧文字搜索立即失去命中。打开另一执行可见对应的记录，上一执行的详情随之收起。另加载 180 条记录，浏览器只挂载可见行，仍可搜索到第 177 条。桌面和窄屏的这些操作均未调用图片读取或发起外部连接。[浏览器操作](../../../../../tests/community/trajectory-views.test.mjs)
- 对同一组记录分别按执行顺序和实际时间绘制。缺少时间的待定记录仅进入顺序视图。实际耗时保留操作间隔，在选中一段重叠时间时，命中两条记录。窗口化列表沿用上游采用的 TanStack Virtual，差异视图使用 jsdiff。[第三方声明](../../../../../packages/teloa/workbench/src/client/conversation/trajectory/NOTICE.md)

| 状态   | 桌面                                                                                                                                       | 窄屏                                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 有记录 | [固定版](skeleton-screens/original-trajectory-comparison-desktop.png) · [迁入](skeleton-screens/current-trajectory-comparison-desktop.png) | [固定版](skeleton-screens/original-trajectory-comparison-narrow.png) · [迁入](skeleton-screens/current-trajectory-comparison-narrow.png) |
| 空记录 | [固定版](skeleton-screens/original-trajectory-empty-desktop.png) · [迁入](skeleton-screens/current-trajectory-empty-desktop.png)           | [固定版](skeleton-screens/original-trajectory-empty-narrow.png) · [迁入](skeleton-screens/current-trajectory-empty-narrow.png)           |
