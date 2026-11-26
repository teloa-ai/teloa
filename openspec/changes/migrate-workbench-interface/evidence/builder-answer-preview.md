# C03、W09 搭建助手的草稿保存回执

原工作台在搭建助手回复下显示「草案预览状态」。基线 `61192a3b` 从同一轮回复对应的宿主事件读取保存结果。独立工作台从平台读回本人保存的草稿版本，在原建议下显示结果。[原组件](../../../../packages/client/ui-workbench/src/client/BusinessBuilderPreviewMessage.tsx) · [搭建助手](../../../../packages/teloa/workbench/src/client/resource-drafts/AssistantPanel.tsx)

| 浏览器宽度 | 原组件                                                       | 发行工作台                                                  | 取样大小 |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------------------- | -------- |
| 1360 像素  | [原提示](skeleton-screens/original-builder-receipt-1360.png) | [保存后](skeleton-screens/current-builder-receipt-1360.png) | 379 × 46 |
| 390 像素   | [原提示](skeleton-screens/original-builder-receipt-390.png)  | [保存后](skeleton-screens/current-builder-receipt-390.png)  | 318 × 46 |

2026-11-26，原组件使用合成的完整保存回执，在与实际页面相同的栏宽取样。两种宽度的文案、换行、颜色和字形均相同。按行比对，桌面两行、窄屏首行的文字纵向相差 1 像素。

- 在 Firefox 给同一问题返回两个定义。仅收到建议时页面没有保存提示。本人选第二段并保存，平台按问题号、基准版本、选段位置与摘要读回 v2。改看第一段时提示收起，刷新自动选回已保存的第二段。此时正式团队数量仍为零。
- 本人手动修订成 v3 后，原回复显示「这段建议已保存为草稿 v2」。另一问题迟到的建议没有保存回执。未登录请求读取该次建议得到 401。

发行工作台构建、TypeScript 和三个社区测试文件通过，6/6，耗时 1 分 14 秒。测试覆盖从首页起草、查询原回复、保存摘录、多标签页编辑、另行采用和文件导出。[Firefox 验收](../../../../tests/community/resource-drafts-browser.test.mjs) · [问题与固定草稿版本的对应](../../../../tests/community/resource-drafts.test.mjs) · [资源导出](../../../../tests/community/draft-file-sharing.test.mjs)

同一原注册还负责在员工答复下署名，其独立控件与两种视口的对照见[已确认回复下的员工署名](employee-mention-reference.md#已确认回复下的员工署名)。
