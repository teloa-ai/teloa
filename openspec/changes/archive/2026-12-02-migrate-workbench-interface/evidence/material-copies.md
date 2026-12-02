# L02 从资料的固定版本另存副本

在「资料库」打开个人资料，选择一个已保存版本，点「复制一份再改」。副本保留原资料号、版号和摘要。可在副本里另起标题、编辑及预览正文，保存后原资料和已有引用仍指向各自的版本。[使用说明](../../../../../docs/teams/material-editions.md#从固定版本复制一份)

| 视口       | 原资料副本编辑器                                                | 新平台实际页面                                                 |
| ---------- | --------------------------------------------------------------- | -------------------------------------------------------------- |
| 1366 × 900 | [桌面原图](skeleton-screens/original-material-copy-desktop.png) | [桌面页面](skeleton-screens/current-material-copy-desktop.png) |
| 390 × 844  | [窄屏原图](skeleton-screens/original-material-copy-narrow.png)  | [窄屏页面](skeleton-screens/current-material-copy-narrow.png)  |

原图取自基线 `61192a3b` 的 `LibraryLocalCopyDocument`、`LibrarySourceEditor` 和对应样式。两端用同一份虚构的 `handbook.md`，只截取同宽高的阅读面板。新页面保留副本名称、保存、取消、源码行号与编辑/预览切换；底部可展开确认来源版本，从已保存的副本可返回原版。回执丢失时新增核对入口。

- 在实际 PostgreSQL 上保存个人资料的第一版，更新原件后仍能按第一版建立独立副本。平台核对固定版本和原件内容，重复和并发提交同一请求只能建一份。员工预览、跨团队版本及不匹配的摘要都被拒绝。团队采用副本后，其读取结果不会包含个人的来源路径。[接口与可见范围](../../../../../tests/community/material-copy.test.mjs)
- Firefox 从历史版本发起复制，编辑后刷新仍可找回原草稿。请求未到平台时，点「核对原复制请求」只查询；确认没有回执后，手动按原编号和内容提交一次。对于已经保存但响应丢失的请求，核对直接打开原副本，无须重复提交。[导入资料的浏览器操作](../../../../../tests/community/material-copy.test.mjs) · [本机跟踪资料的浏览器操作](../../../../../tests/community/tracked-materials-browser.test.mjs)
- 资料目录、关键词检索、固定版本引用、撤权、群内发布副本与对话文件等 14 份测试文件在 2026-11-25 联跑，23/23 通过。随后联跑独立副本、跟踪来源和团队采用等 4 份文件，7/7 通过，用时 1 分 54 秒。两轮有重叠用例。[目录和收藏](material-library.md) · [检索命中与旧授权](retrieval-excerpts.md) · [资料被哪些工作引用](material-usage.md) · [群成果和离线文件](group-published-artifacts.md)
