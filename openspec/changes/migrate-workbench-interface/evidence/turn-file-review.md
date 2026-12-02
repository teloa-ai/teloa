# C03、C05、S03 本轮文件改动审阅

文件卡、右栏文件选择器、语法高亮和逐行对照取自固定版 DSH 的 `ui-deliverables`。这次验证使用独立工作台组件和虚构的文件对照。正式对话从原 Node 打开回复中关联的工作文件。原轮文件差异采用[项目负责人确认的留存规则](../../../../docs/architecture/foundation/a2-teloa-node/execution-and-data.md#本轮文件差异)。[设计事项](../design.md#一轮执行结束后的文件差异) · [来源与许可证](../../../../packages/teloa/workbench/src/client/files/change-review/NOTICE.md) · [回复中已有的工作文件入口](reply-files.md#读取原环境中的工作文件)

从固定提交单独取出原组件，在同一 Firefox、字体、亮色主题及样本下对照。桌面取景为 720 × 389，窄屏为 390 × 389。每种宽度的原版与新版 PNG 逐字节相同。

| 视口 | 原版                                                             | 迁入后                                                            |
| ---- | ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| 桌面 | [原组件](skeleton-screens/original-turn-file-review-desktop.png) | [独立组件](skeleton-screens/current-turn-file-review-desktop.png) |
| 窄屏 | [原组件](skeleton-screens/original-turn-file-review-narrow.png)  | [独立组件](skeleton-screens/current-turn-file-review-narrow.png)  |

| 操作                     | 实际结果                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 打开六份改动文件的卡片   | 初始显示四行，键盘展开后显示六行。展开清单之前，文件对照读取次数为零。                                                                   |
| 切换对照方式             | 右栏按原版从双栏开始，支持单栏、换行和从选中的文件打开完整预览。只删除或只添加的文件自动用单栏。二进制文件和超过上限的文件分别说明原因。 |
| 等待一份文件时切到另一轮 | 即使两轮的文件路径相同，原读取也会取消。模拟迟到的成功答复，页面继续显示新一轮的内容。                                                   |
| 文件身份不一致，随后重试 | 文件名相同但路径不符的答复显示读取失败。按「重试」后只打开当前文件的改动。5,100 行样本按原组件上限显示前 5,000 行。                      |

用 Firefox 在 1280 像素和 390 像素两种宽度操作。串行运行 `file-change-review.test.mjs`、`reply-working-files-browser.test.mjs`、`working-files-browser.test.mjs`，4/4 通过，用时 100 秒。后两份用例另行连接真实配对的测试 Node，覆盖当前工作文件的读取、断线和取消配对。工作台类型检查通过。[审阅控件](../../../../tests/community/file-change-review.test.mjs) · [打开原环境的文件](../../../../tests/community/reply-working-files-browser.test.mjs)

## 从正式对话打开本轮差异

2026-12-02，Firefox 在 390 像素视口使用标准私人对话的「留存本轮文件差异」。默认轮实际写入文件，平台不提供差异入口。本轮开启后由固定版 DSH 执行修改，Git 工作树清单同时包含文件工具与 Shell 写入。发送受理后开关自动关闭；变更开关再复用原请求号会被拒。打开原回复前未读取差异，打开后菜单可选实际文件。之后再改磁盘文件，历史仍显示本轮开始、结束的文本。原 Node 离线、跨消息查询、员工视角以及平台数据库中无差异正文，均已核对。[正式对话测试](../../../../tests/community/personal-environment-tools.test.mjs)
