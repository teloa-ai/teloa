# 对话中的「复核后交付」

在基准 `61192a3b` 的 `DeliveryReviewContextView.tsx` 中，宿主按模型给出的编辑计划处理提交前的草稿，随后追加带来源和摘要的正文。该卡显示 Markdown、复制全文、复核记录、修改数和摘要不一致提示。新版已独立保存原卡及样式。原组件所用的 DSH 插槽由调用方提供的、对当前读者可见的固定记录代替。[迁入组件](../../../../../packages/teloa/workbench/src/client/conversation/inspection/ReviewedDeliveryCard.tsx)

| 视口            | 原版                                                         | 独立组件                                                      |
| --------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| 桌面 1366 × 844 | [原卡](skeleton-screens/original-reviewed-delivery-1366.png) | [迁入后](skeleton-screens/current-reviewed-delivery-1366.png) |
| 窄屏 390 × 844  | [原卡](skeleton-screens/original-reviewed-delivery-390.png)  | [迁入后](skeleton-screens/current-reviewed-delivery-390.png)  |

2026-11-26，用相同的合成正文、两处修改、简体中文和浅色主题，在 Firefox 中用键盘展开复核记录。两对裁图分别为 440 × 194 和 374 × 253，对应像素逐点相同。[对照输入与浏览器操作](../../../../../tests/community/reviewed-delivery-card.test.mjs)

复制按钮把包含原换行和 Markdown 标记的完整正文提交给测试剪贴板。拒绝写入时显示失败。换成另一版后，迟到的成功回执无法改变新卡片。有效摘要与正文不符时显示提示，缺少有效摘要时保留可阅读的正文。正文内的外部图片只呈现替代文字。收回当前记录后卡片消失，测试期间浏览器向外发送的请求为零。

将卡片、手动接续和能力卡的三份浏览器测试串行运行，6 项全部通过，耗时 18.4 秒。

工作台任务详情已有本人接受或退回固定报告版本的入口。这里比对的是提交前由模型参与的编辑。首次发行是否启动该步骤另行确认，当前卡片只在独立验收装配。[产品取舍](../design.md#提交前的自动审稿) · [本人按版本验收](attention-source-drawer.md)
