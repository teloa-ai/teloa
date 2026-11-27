# 对话工具过程组的源码来源

标题、图标、折叠和滚动取自固定版 DSH 的 `ChatGroupSeat.tsx`、`ChatGroupSeat.module.css`、`step-process.ts`、`use-process-scroll.ts` 和 `use-scroll-follow.ts`。高亮文字沿用 `ui-primitives` 的 `TextShimmer`。工作台按平台交付的工具回执决定当前标题和各行状态。[固定版对话源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-chat/src/client/chat) · [上游 MIT 许可证](../LICENSE)

逐项“查看”按钮和可独立滚动的输出区取自同一版本的 `ToolRow.tsx` 和 `ToolRow.module.css`。查看能力查询时，工作台按这次调用的标识读取平台保存的结果，并在原调用下展示。[固定版工具行源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-tool/src/client/tool/components)
