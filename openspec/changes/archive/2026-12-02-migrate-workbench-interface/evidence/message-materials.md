# 从原消息保存本人资料

## 来源与操作

L03 的原消息抽屉取自 `61192a3b` 的 `packages/client/ui-workbench/src/client/ResourceMessageDrawer.tsx` 和同名样式。新版沿用抽屉的标题、时间、正文、返回原对话及关闭动作，以高亮标出本人保存的选段。抽屉通过平台读取原消息。点「打开原对话」回到来源群或单聊。

桌面视口 1366 × 900 时抽屉宽 520 像素，390 × 844 时占满屏宽。两版均用 Firefox 和简体中文显示同一段虚构文本。[原版桌面](skeleton-screens/original-material-message-desktop.png) · [迁后桌面](skeleton-screens/current-material-message-desktop.png) · [原版窄屏](skeleton-screens/original-material-message-narrow.png) · [迁后窄屏](skeleton-screens/current-material-message-narrow.png)

## 验证结果

- PostgreSQL 中，两个并发的相同请求返回同一份资料的第 1 版。换原消息、改选段、选择不存在的文件夹、使用过期目录修订或沿用同一请求号改标题，分别得到相应的拒绝。原消息变化后仍能读取已保存的正文。团队显式采用这一版后能读到选段，团队资料响应中没有原群编号。
- Firefox 从协作群选取一段带表情的文字，指定资料文件夹后，在提交前触发一次窗口焦点刷新。修复前消息行重载会关闭抽屉，如今已填的标题、选段和目标都保留。测试让首次提交在平台落库后丢失回执，重载原群后由本人核对，两次请求内容及编号完全相同，目标目录只出现一份资料。
- 资料页重新读取原消息并验证完整正文的摘要。两个视口均能看到高亮选段和原文，点返回后可打开同一群。私人对话中另开保存面板再取消，目录中的资料数保持不变。

复验命令为 `node --test tests/community/message-materials.test.mjs`，接口和浏览器两项通过。连同员工资料、私聊、群侧聊、任务回执与资料版本等 10 个测试文件，17 项通过。设置 `TELOA_UI_EVIDENCE` 为截图目录可重取迁后的两个画面。批量准备检索资料、渲染消息里其他引用仍按 L03 单独核对。[逐页清单](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03) · [接口和浏览器用例](../../../../../tests/community/message-materials.test.mjs)

## 保存结果与原请求核对

本人从消息里点「存成资料」后，抽屉沿用原工作台保存卡的图标、标题、版本信息和打开按钮。卡片显示本人提交的标题、平台确认的资料版本及正文 SHA-256 的前 12 位，链接直接打开这一版。原卡中的知识与资源双版本、类别、主题和运行记录来自旧工具。本人的手动保存只创建一份资料，旧工具在原聊天消息里的回执另行接入。原保存卡 `61192a3b:packages/client/ui-workbench/src/client/KnowledgeSaveReceiptCard.tsx` · [工作台保存卡](../../../../../packages/teloa/workbench/src/client/library/KnowledgeSaveReceiptCard.tsx)

| Firefox 视口 | 固定基准的工具回执                                            | 本人手动保存的实际回执                                           |
| ------------ | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1366 像素    | [原桌面](skeleton-screens/original-material-save-desktop.png) | [工作台桌面](skeleton-screens/current-material-save-desktop.png) |
| 390 像素     | [原窄屏](skeleton-screens/original-material-save-narrow.png)  | [工作台窄屏](skeleton-screens/current-material-save-narrow.png)  |

2026-11-26，用群消息中的「保留的选段🙂」实际创建资料。旧构建收到整条消息的摘要时仍给出了成功链接。修正后依次模拟首次回执丢失、返回全文摘要、返回第 2 版、缺少字段，页面保留同一选段和请求。第 5 次读到真实回执后才出现打开按钮。五次请求内容相同，目录只有一份资料。用键盘从回执打开第 1 版，仍可找回原群消息及高亮选段。

工作台类型检查与发行构建通过。与资料目录、员工引用来源、跨项目记忆依据的四个测试文件联跑，9/9 通过，用时 2 分 20 秒。[真实平台与 Firefox 用例](../../../../../tests/community/message-materials.test.mjs)

### 切换屏宽后核对高亮选段

2026-11-27，`1744d026` 的整套回归在核对高亮选段的横向位置时失败，原断言未记录失败视口和坐标。在同一构建上保留原断言并记录实际尺寸，1366 像素视口中的选段占第 867 至 949 像素，390 像素视口中占第 21 至 103 像素。这次复验通过，未能重现越界。

现先等 Firefox 报告所选屏宽和高度，再在同一页面读取选段或回执的左右坐标。失败信息包含目标尺寸、实际视口和两边的位置。在原入口运行 `node --test tests/community/message-materials.test.mjs`，2/2 通过，用时 28.1 秒。[保存、原文与屏宽验收](../../../../../tests/community/message-materials.test.mjs)

## 回执丢失时只读核对

2026-11-27，在 `804db5b5` 的构建上截住第一次提交。重开原群的抽屉后点击「核对未完成请求」，工作台会发第二次保存，平台也没有资料保存回执的读取地址。新用例在该构建上两项都失败。

修正后，在 Firefox 截住第一次提交，资料目录中为零份。服务器两次查询均返回「暂无回执」，测试把第一次返回的请求号换成其他编号，页面只允许继续核对。第二次回执匹配后，本人按「重新提交原选择」，平台实际保存成功，测试随即截住保存响应。接下来的核对依次收到不匹配的正文摘要、版本、请求摘要和缺少字段的结果，页面均保留原选段。收到完整回执才可打开第 1 版、回到原群。

全程两次写请求内容及请求号相同，七次核对均为 GET，最终目录只有一份资料。接口测试另查实，空查询没有预留写请求，未登录返回 401，员工视角返回 403，错误输入摘要返回 409。同一资料从复制回执地址查询返回 404。连同原复制资料的接口与 Firefox 用例，`node --test --test-concurrency=1 tests/community/message-materials.test.mjs tests/community/material-copy.test.mjs` 共 4/4 通过，用时 58.0 秒。[接口与浏览器](../../../../../tests/community/message-materials.test.mjs) · [资料复制](../../../../../tests/community/material-copy.test.mjs)

## 刷新原消息时返回原对话

Firefox 在资料抽屉按住「打开原对话」，待原消息重新校验、选段暂时收起后松开鼠标。Ubuntu 上的原构建没有打开链接。修正后，松开仍定位到原群的同一条消息，消息由群接口重新查权读取。如果在松开前已收到拒绝访问的响应，则留在资料页。重试后可以再次打开。

macOS 与 Ubuntu 的消息资料测试各 2/2 通过。Ubuntu 还联跑了资料复制，两份测试文件共 4/4 通过。macOS 首次在刷新群页等待所有资源加载时超时，最终用例直接核实群历史响应中含有原消息。[浏览器与接口用例](../../../../../tests/community/message-materials.test.mjs)

## 原消息被拒绝后重试

macOS 在 `ae5df10b` 上运行全量测试时，第 243 项等待点击「重试」超时。单独复现时，先让原消息请求返回 403，再暂扣后台刷新成功的响应。此时原文已收起，但刷新也提前收起了重试按钮。

修正后，Firefox 在自动刷新未收到响应时仍能点击重试。测试核对平台收到另一次读取请求，期间页面没有展示原文，放行响应后才显示原消息。顺序联跑消息资料和资料复制，macOS 4/4 通过（90.0 秒），Ubuntu 4/4 通过（66.3 秒）。[原消息与浏览器重试用例](../../../../../tests/community/message-materials.test.mjs)
