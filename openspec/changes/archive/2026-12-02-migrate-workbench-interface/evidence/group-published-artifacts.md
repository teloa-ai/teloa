# C07、L04 从协作群打开已发布成果

群输入框沿用「添加资料版本」。在「成果」中选定副本时，卡片显示标题、版本和原接收方。工作台从群消息或成果目录打开同一份正文和附件。[使用说明](../../../../../docs/teams/group-discussions.md#群里的报告和成果文件) · [平台读取边界](../../../../../docs/architecture/modules/c4-conversations-and-groups.md#群消息中的已发布成果)

| Firefox 视口 | 原群成果区域                                                    | 独立工作台                                                       |
| ------------ | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1366 × 900   | [原桌面图](skeleton-screens/original-group-results-desktop.png) | [当前桌面图](skeleton-screens/current-group-results-desktop.png) |
| 390 × 844    | [原窄屏图](skeleton-screens/original-group-results-narrow.png)  | [当前窄屏图](skeleton-screens/current-group-results-narrow.png)  |

原图在 `61192a3b` 的 `GroupWorkResults`、`group-result-index`、`WorkArtifactCard` 和原样式上渲染一份合成报告。当前图取自同宽度的群成果区域，数据来自正式平台。原有数量、分享人、时间和「来源消息」都可见，卡片增加发布接收方。源码清册在 C07、L04 分别登记群目录和阅读器。[目标文件清册](../../../../../config/workbench-migration-targets.json)

- 本人只发送成果引用，切群再返回仍可找回未发出的选择。点副本核对正文和已选附件，从「来源消息」用键盘焦点回到实际分享的那条发言。窄屏读者正查看时，另一端撤回副本，正文和下载入口随即收起。[协作群 Firefox 操作](../../../../../tests/community/group-published-artifacts.test.mjs)
- 同一副本重复分享，成果目录只有一项，定位到最近可见的那条消息。两份附件选择不同的副本各自保留，同一条消息里的两份副本可以稳定分页。分享第二版后，早版可从版本历史打开；撤回第二版后，目录重新按当前可见版本分组。不同群、成员、重新入群、错误摘要和部分失败均经过实际接口核对。[PostgreSQL 和两团队用例](../../../../../tests/community/group-published-artifacts.test.mjs)
- 用脚本化 Node 经配对协议登记对话文件，再从原对话阅读器发布。停止 Node 并清理原临时上传后，Firefox 仍能从群消息预览同一份正文，下载字节与最初的合成文件一致。[对话文件和群副本](../../../../../tests/community/artifact-publications-browser.test.mjs)

2026-11-25，资料、检索、成果与群引用共 14 份测试文件联跑，23 项全部通过，耗时 3 分 59 秒。工作台、平台及共享契约构建通过，工作台类型检查通过。

2026-11-26，在 Firefox 里按住附件时让群消息重新核对可见范围，直到松开鼠标后才放行查询。修正前会丢失这次选择。修正后核对期间正文收起，浏览器向文件接口发出零次请求。核对通过后打开选中的固定版文件，下载内容与 Node 当初登记的字节一致。随后撤回副本，阅读器收起正文，原文件地址返回 HTTP 410。[群文件与权限刷新用例](../../../../../tests/community/artifact-publications-browser.test.mjs)
