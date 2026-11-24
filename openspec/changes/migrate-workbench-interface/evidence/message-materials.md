# 从原消息保存本人资料

## 来源与操作

L03 的原消息抽屉取自 `61192a3b` 的 `packages/client/ui-workbench/src/client/ResourceMessageDrawer.tsx` 和同名样式。新版沿用抽屉的标题、时间、正文、返回原对话及关闭动作，以高亮标出本人保存的选段。抽屉通过平台读取原消息。点「打开原对话」回到来源群或单聊。

桌面视口 1366 × 900 时抽屉宽 520 像素，390 × 844 时占满屏宽。两版均用 Firefox 和简体中文显示同一段虚构文本。[原版桌面](skeleton-screens/original-material-message-desktop.png) · [迁后桌面](skeleton-screens/current-material-message-desktop.png) · [原版窄屏](skeleton-screens/original-material-message-narrow.png) · [迁后窄屏](skeleton-screens/current-material-message-narrow.png)

## 验证结果

- PostgreSQL 中，两个并发的相同请求返回同一份资料的第 1 版。换原消息、改选段、选择不存在的文件夹、使用过期目录修订或沿用同一请求号改标题，分别得到相应的拒绝。原消息变化后仍能读取已保存的正文。团队显式采用这一版后能读到选段，团队资料响应中没有原群编号。
- Firefox 从协作群选取一段带表情的文字，指定资料文件夹后，在提交前触发一次窗口焦点刷新。修复前消息行重载会关闭抽屉，如今已填的标题、选段和目标都保留。测试让首次提交在平台落库后丢失回执，重载原群后由本人核对，两次请求内容及编号完全相同，目标目录只出现一份资料。
- 资料页重新读取原消息并验证完整正文的摘要。两个视口均能看到高亮选段和原文，点返回后可打开同一群。私人对话中另开保存面板再取消，目录中的资料数保持不变。

复验命令为 `node --test tests/community/message-materials.test.mjs`，接口和浏览器两项通过。连同员工资料、私聊、群侧聊、任务回执与资料版本等 10 个测试文件，17 项通过。设置 `TELOA_UI_EVIDENCE` 为截图目录可重取迁后的两个画面。批量准备检索资料、渲染消息里其他引用仍按 L03 单独核对。[逐页清单](../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03) · [接口和浏览器用例](../../../../tests/community/message-materials.test.mjs)
