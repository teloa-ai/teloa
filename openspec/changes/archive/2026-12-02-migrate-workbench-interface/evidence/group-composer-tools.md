# C07 群消息输入框的格式和表情

在群消息输入框点「Markdown 格式工具」，选中文本后可以加粗、斜体、插入链接、有序列表、无序列表、引用或代码。Ctrl 或 Command 加 B、I、E 分别应用粗体、斜体、代码。七个按钮沿用原控件顺序和文字编辑规则。编辑后的 Markdown 随本群草稿保留，发送后同一条消息会显示相应排版。

「插入表情」打开两行、每行六项的选择器。方向键移动，Enter 把选中的表情插到光标处，Escape 关闭并回到触发按钮。打开、选取、关窗和切换群都不会发送消息。达到输入上限时，格式或表情操作会保留原草稿。[原键盘与鼠标操作的 Firefox 验收](../../../../../tests/community/group-composer-tools.test.mjs)

| 条件            | 原格式工具                                                 | 当前格式工具                                                | 原表情面板                                                | 当前表情面板                                               |
| --------------- | ---------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| 桌面 1366 × 900 | [原版](skeleton-screens/original-group-format-desktop.png) | [工作台](skeleton-screens/current-group-format-desktop.png) | [原版](skeleton-screens/original-group-emoji-desktop.png) | [工作台](skeleton-screens/current-group-emoji-desktop.png) |
| 窄屏 390 × 844  | [原版](skeleton-screens/original-group-format-narrow.png)  | [工作台](skeleton-screens/current-group-format-narrow.png)  | [原版](skeleton-screens/original-group-emoji-narrow.png)  | [工作台](skeleton-screens/current-group-emoji-narrow.png)  |

原图取自基线 `61192a3b` 的 `SavedComposer` 工具栏与 `GroupEmojiPicker`，当前图使用已登录工作台。桌面工具栏为 698 × 38 像素，窄屏为 364 × 42，表情面板两端均为 186 × 66。

2026-11-25，协作群目录、格式和表情、文件上传与授权、私人草稿确认共 5/5 通过，耗时 1 分 42 秒。直接从平台读回两支群的历史，确认只有选定的群收到了本人发送的一条消息。[群历史、附件与撤权](../../../../../tests/community/discussion-groups-browser.test.mjs) · [私人草稿确认](../../../../../tests/community/group-reply-drafts.test.mjs)
