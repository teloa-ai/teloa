# C03、W09 搭建助手的草稿保存回执

原工作台在搭建助手回复下显示「草案预览状态」。基线 `61192a3b` 从同一轮回复对应的宿主事件读取保存结果。独立工作台从平台读回本人保存的草稿版本，在原建议下显示结果。原组件 `61192a3b:packages/client/ui-workbench/src/client/BusinessBuilderPreviewMessage.tsx` · [搭建助手](../../../../../packages/teloa/workbench/src/client/resource-drafts/AssistantPanel.tsx)

| 浏览器宽度 | 原组件                                                       | 发行工作台                                                  | 取样大小 |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------------------- | -------- |
| 1360 像素  | [原提示](skeleton-screens/original-builder-receipt-1360.png) | [保存后](skeleton-screens/current-builder-receipt-1360.png) | 379 × 46 |
| 390 像素   | [原提示](skeleton-screens/original-builder-receipt-390.png)  | [保存后](skeleton-screens/current-builder-receipt-390.png)  | 318 × 46 |

2026-11-26，原组件使用合成的完整保存回执，在与实际页面相同的栏宽取样。两种宽度的文案、换行、颜色和字形均相同。按行比对，桌面两行、窄屏首行的文字纵向相差 1 像素。

- 在 Firefox 给同一问题返回两个定义。仅收到建议时页面没有保存提示。本人选第二段并保存，平台按问题号、基准版本、选段位置与摘要读回 v2。改看第一段时提示收起，刷新自动选回已保存的第二段。此时正式团队数量仍为零。
- 本人手动修订成 v3 后，原回复显示「这段建议已保存为草稿 v2」。另一问题迟到的建议没有保存回执。未登录请求读取该次建议得到 401。

发行工作台构建、TypeScript 和三个社区测试文件通过，6/6，耗时 1 分 14 秒。测试覆盖从首页起草、查询原回复、保存摘录、多标签页编辑、另行采用和文件导出。[Firefox 验收](../../../../../tests/community/resource-drafts-browser.test.mjs) · [问题与固定草稿版本的对应](../../../../../tests/community/resource-drafts.test.mjs) · [资源导出](../../../../../tests/community/draft-file-sharing.test.mjs)

同一原注册还负责在员工答复下署名，其独立控件与两种视口的对照见[已确认回复下的员工署名](employee-mention-reference.md#已确认回复下的员工署名)。

## 答复和后台停止回执较慢时

2026-11-27，在 Firefox 让配对 Node 回答同一条建队请求，给平台已返回的建议加上 1.25 秒传输延迟。另在暂停后台工作后，等 Node 确认停止，让平台读取实际在途数量的响应晚到 2.2 秒。两次读取分别比原页面的 750 毫秒、1.5 秒轮询间隔更长。修复前两项均超时，建队页面看不到可选定义，后台状态也一直显示有一项工作在运行。

工作台现在等当前读取返回再计时。复验时，建队页面读到两份可选定义，本人选中一份后才存为草稿；平台只登记原问题和一次助手答复。后台控件在 Node 确认后显示「后台工作已暂停」，先前的执行仍可按原记录核对。这两项及群回复的两项联验串行 4/4 通过，用时 152.1 秒。[搭建助手用例](../../../../../tests/community/resource-drafts-browser.test.mjs) · [后台暂停用例](../../../../../tests/community/background-control.test.mjs) · [群回复](group-reply-drafts.md#等待私人答复时让在途读取完成)
