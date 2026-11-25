# C07 协作群的本地附件

原版取自 `61192a3b` 的 `SavedCollaborationPage`、`GroupAttachmentPreview`、`GroupMaterialsPanel` 和共享只读组件 `DocumentPreview`。新版保留输入框里的加号、上传状态、重试、群资料和成员旁的「授权」。固定版本的文件读写由平台提供。四张图使用同一份合成 Markdown、简体中文与浅色主题。

| 视口       | 原版预览                                                   | 新工作台预览                                              |
| ---------- | ---------------------------------------------------------- | --------------------------------------------------------- |
| 1366 × 900 | [原桌面](skeleton-screens/original-group-file-desktop.png) | [新桌面](skeleton-screens/current-group-file-desktop.png) |
| 390 × 844  | [原窄屏](skeleton-screens/original-group-file-narrow.png)  | [新窄屏](skeleton-screens/current-group-file-narrow.png)  |

2026-11-25，Firefox 从正式工作台进入协作群，选择一个 Markdown 文件。第一次上传遇到 503，页面保留原文件并允许重试。上传未完成时发送按钮禁用。重试后，切到另一个群再返回仍能看到同一份待发附件和原来输入的文字。分别向输入框派发带文件的拖放和粘贴事件，两个文件均可单独移除。最后只发送最初的 Markdown。[浏览器用例](../../../../tests/community/group-files-browser.test.mjs)

本人选择员工视图时，未授权文件的名称不可见。在成员面板勾选此文件并保存后，员工视图可以打开原版预览、查看源文本、下载并核对完整字节。在另一标签页确认撤回，已开的预览随即收起正文和下载按钮，原文件接口返回 404。桌面抽屉宽 520 像素，窄屏占满 390 像素。原版截图使用固定内容的旧组件，实际读写和授权回执取自新平台。

员工授权面板一次保存本人改动的各项选择。有一项版本已变时，整次保存返回冲突，其他文件的授权保持原状；重复提交已生效的选择会读回同一授权版本。[接口联验](../../integrate-community-backend/verification/group-files.md) · [接口与冲突测试](../../../../tests/community/group-files.test.mjs)

同日把群文件、群历史、私人回复和资料跳回群原文共 6 个测试文件联跑，7/7 通过，耗时 1 分 19 秒。逐页源码检查仍能在实际构建中定位 53/53 行目标。
