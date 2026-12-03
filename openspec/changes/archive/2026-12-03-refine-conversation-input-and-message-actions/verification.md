# 验证记录

2026-12-03。在本机回环服务、测试数据库、配对的测试 Node 和 Firefox 中复验。页面经平台读取真实消息与用量，下一条建议由测试模型提供。

## 截图问题的复现

- 在改动前的 `fda067cf` 构建，1420 × 900 视口中，建议首字相对编辑区位于 (18, 8.5)，实际输入位于 (14, 6.5)，水平差 4 px、垂直差 2 px。Tab 采纳后继续键入，新增字符出现在句首。原采纳处理还把该轮标记为已关闭。
- 在同一版本查看历史轮次，不悬停时复制按钮不可见。原时间和附加操作分别处于不同位置，有些按钮还受第二层悬停样式控制。

## 需求对应

| 场景             | 实际结果                                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 建议和首行       | 在 1420 px 和 390 px 视口，用浏览器 Range 比较建议和手写正文的首字位置，水平和垂直偏差均在 1 CSS px 内。窄屏长建议换行且完整位于编辑区内。                                                                            |
| 手写、采纳、清空 | 键入时建议隐藏，删空可重新采纳。Tab 后追加的文字位于句末，删空再次出现同一建议。Escape 收起后，同一轮再输入和删空也保持关闭。对话里仍只有原先的两条消息。                                                             |
| 附件、组字与键盘 | 放入附件或开始中文组字时，建议让出输入区域。移除附件或删空已输入的字后建议恢复。Shift+Tab 可以正常移出编辑器。                                                                                                        |
| 消息底栏         | 在 1400 px 浅色桌面和 390 px 深色窄屏上检查两类历史消息。可用按钮在鼠标离开后仍可见且留在视口中，图标宽度、点击区高度与默认前景色一致，时间在行尾。带用量的回复可以展开真实分项。缺失用量的回复只保留实际可用的操作。 |
| 触控             | 在 390 px 触控模拟中，操作按钮高度至少为 36 CSS px，可点按打开本轮用量。窄屏下用量与时间一起换行。                                                                                                                    |

## 工程检查

- `node --test --test-concurrency=1 tests/community/auxiliary-browser.test.mjs tests/community/reply-history.test.mjs` 通过 2 项专项测试。
- `node --test --test-concurrency=2 tests/community/workbench-chat.test.mjs tests/community/composer-inspection.test.mjs tests/community/conversation-feedback.test.mjs tests/community/work-home.test.mjs tests/community/side-chats-browser.test.mjs tests/community/workbench-shortcuts.test.mjs tests/community/conversation-attachments-browser.test.mjs` 通过 19 项相关回归。
- `pnpm --filter @teloa/workbench build`、`pnpm --filter @teloa/workbench typecheck`、`pnpm check:workbench-sources` 和 `pnpm check:quality --base a362f484` 均通过。
- `openspec validate refine-conversation-input-and-message-actions --strict` 通过。归档同步了两条行为要求，随后 `openspec validate --all --strict` 通过全部 13 项。

本轮交互核验使用本机 Firefox 的桌面视口、窄屏和触控模拟。未运行物理手机或全仓完整测试。
