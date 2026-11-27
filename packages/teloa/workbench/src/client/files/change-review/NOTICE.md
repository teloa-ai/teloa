# 文件改动审阅的源码

文件卡、审阅页、对照渲染、样式和中英文原词条取自 DeepSeek Harness `687f282e8625c6b8d11ff58211a90524be2e4317` 的 `packages/client/ui-deliverables/src/client`。语法高亮读取器取自同一提交的 `packages/client/ui-primitives/src/code-highlighting.ts`。保留上游署名和 [MIT 许可证](../LICENSE)。

独立组件使用 Teloa 的菜单、浮层、路径标签和语法高亮。调用方提供本轮文件清单，按所选文件读取对照，并决定可用的打开操作。
