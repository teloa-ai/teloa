# 员工回复里的来源

在员工一对一对话和项目成员对话里，打开一条已确认回复下方的「来源」即可回看当次用到的资料。同一版本有多个片段时，按钮只出现一次，点开后按原文顺序显示各段和行号。两份同名资料分别打开。关闭回到这条回复，刷新原地址仍能定位。原 Node 已离线时，由平台从固定版本读回正文。[C08 原入口](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c08) · [L03 资料引用](../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03)

## 来源和权限

平台只在核验团队 Node 的签名、员工、执行和实际授权后登记已发出片段的资料号、版本及 Unicode 码点范围。同一执行读同一片段两次只有一条记录。目录列表、仅命中标题和空的读取不生成来源按钮。已确认的原回复通过执行号和回复消息号与这些记录关联。[工具回执](../../../../packages/teloa/platform/src/domains/employee-dialogues/materials.ts) · [固定版本与范围](../../../../packages/teloa/platform/src/domains/storage/dialogue-material-sources.ts)

工作台按已显示消息的游标区间取来源。右栏按对话、回复和来源号分页回读，每次核对当前团队采用的版本、员工读权和项目成员资格。取消允许检索后，原检索命中不可再读。若同轮还凭员工读权明确读过一段，这一段仍可打开。撤回读权后，原来源地址也不能取得标题或正文。[平台读取接口](../../../../packages/teloa/platform/src/domains/employee-dialogues/sources.ts) · [工作台来源按钮](../../../../packages/teloa/workbench/src/client/conversation/DialogueMaterialSources.tsx)

## 界面和回执

桌面和 390 像素宽的 Firefox 使用同一组虚构手册。原图用基准 `61192a3b` 的 `RetrievalSourceLinks` 从合成工具回执生成，新图取自真实工作台。两端均显示两个同名的第 1 版按钮，其中一份包含两处不同的原文。[原版桌面](skeleton-screens/original-dialogue-sources-desktop.png) · [新版桌面](skeleton-screens/current-dialogue-sources-desktop.png) · [原版窄屏](skeleton-screens/original-dialogue-sources-narrow.png) · [新版窄屏](skeleton-screens/current-dialogue-sources-narrow.png)

- 已发出工具结果、员工还未提交回复时，平台返回零条可见来源。模型只在回答中写下资料名，同样返回零条。
- 关闭 Node 后，用鼠标打开两段原文，用键盘打开另一份同名手册，再刷新链接、撤回检索资格和员工读权。已打开的正文被收起。把来源号换到另一条回复、原输入消息或另一段对话，读取返回 404。
- 同一项目回复明确读取 66 段，来源目录分两页，正文分五页。移出项目成员后列表为空，原地址不能再读取，原对话仍保留已确认消息。
- 另用固定 DSH 引擎和合成模型服务跑真实的资料读取和修订。原回复的来源仍指向当时读取的第 1 版。12 个相关社区测试文件共 17 项通过。[浏览器和分页联验](../../../../tests/community/dialogue-material-sources.test.mjs) · [固定 DSH 实测](../../../../tests/community/employee-dialogues.test.mjs)

## 概览加载时打开资料来源

在 Firefox 按住「资料来源」，让正在加载的概览返回，并核对折叠栏已经离开按下时的坐标。修正前，在原处松开鼠标不会展开来源。修正后，同一操作能打开原栏，点进所选手册后仍按当次对话核对原文。主动拖出再松开会取消操作。资料来源、对话概览及资料使用记录三份测试共 4 项通过，用时 25 秒。[资料来源操作](../../../../tests/community/dialogue-material-sources.test.mjs) · [折叠栏](../../../../packages/teloa/workbench/src/client/conversation/overview/ResourceCitationHistory.tsx)
