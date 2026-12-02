# 员工回复里的来源

在员工一对一对话和项目成员对话里，打开一条已确认回复下方的「来源」即可回看当次用到的资料。同一版本有多个片段时，按钮只出现一次，点开后按原文顺序显示各段和行号。两份同名资料分别打开。关闭回到这条回复，刷新原地址仍能定位。原 Node 已离线时，由平台从固定版本读回正文。[C08 原入口](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c08) · [L03 资料引用](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03)

## 来源和权限

平台只在核验团队 Node 的签名、员工、执行和实际授权后登记已发出片段的资料号、版本及 Unicode 码点范围。同一执行读同一片段两次只有一条记录。目录列表、仅命中标题和空的读取不生成来源按钮。已确认的原回复通过执行号和回复消息号与这些记录关联。[工具回执](../../../../../packages/teloa/platform/src/domains/employee-dialogues/materials.ts) · [固定版本与范围](../../../../../packages/teloa/platform/src/domains/storage/dialogue-material-sources.ts)

工作台按已显示消息的游标区间取来源。右栏按对话、回复和来源号分页回读，每次核对当前团队采用的版本、员工读权和项目成员资格。取消允许检索后，原检索命中不可再读。若同轮还凭员工读权明确读过一段，这一段仍可打开。撤回读权后，原来源地址也不能取得标题或正文。[平台读取接口](../../../../../packages/teloa/platform/src/domains/employee-dialogues/sources.ts) · [工作台来源按钮](../../../../../packages/teloa/workbench/src/client/conversation/DialogueMaterialSources.tsx)

## 界面和回执

桌面和 390 像素宽的 Firefox 使用同一组虚构手册。原图用基准 `61192a3b` 的 `RetrievalSourceLinks` 从合成工具回执生成，新图取自真实工作台。两端均显示两个同名的第 1 版按钮，其中一份包含两处不同的原文。[原版桌面](skeleton-screens/original-dialogue-sources-desktop.png) · [新版桌面](skeleton-screens/current-dialogue-sources-desktop.png) · [原版窄屏](skeleton-screens/original-dialogue-sources-narrow.png) · [新版窄屏](skeleton-screens/current-dialogue-sources-narrow.png)

- 已发出工具结果、员工还未提交回复时，平台返回零条可见来源。模型只在回答中写下资料名，同样返回零条。
- 关闭 Node 后，用鼠标打开两段原文，用键盘打开另一份同名手册，再刷新链接、撤回检索资格和员工读权。已打开的正文被收起。把来源号换到另一条回复、原输入消息或另一段对话，读取返回 404。
- 同一项目回复明确读取 66 段，来源目录分两页，正文分五页。移出项目成员后列表为空，原地址不能再读取，原对话仍保留已确认消息。
- 另用固定 DSH 引擎和合成模型服务跑真实的资料读取和修订。原回复的来源仍指向当时读取的第 1 版。12 个相关社区测试文件共 17 项通过。[浏览器和分页联验](../../../../../tests/community/dialogue-material-sources.test.mjs) · [固定 DSH 实测](../../../../../tests/community/employee-dialogues.test.mjs)

## 概览加载时打开资料来源

在 Firefox 按住「资料来源」，让正在加载的概览返回，并核对折叠栏已经离开按下时的坐标。修正前，在原处松开鼠标不会展开来源。修正后，同一操作能打开原栏，点进所选手册后仍按当次对话核对原文。主动拖出再松开会取消操作。资料来源、对话概览及资料使用记录三份测试共 4 项通过，用时 25 秒。[资料来源操作](../../../../../tests/community/dialogue-material-sources.test.mjs) · [折叠栏](../../../../../packages/teloa/workbench/src/client/conversation/overview/ResourceCitationHistory.tsx)

### 两次按下分别核对目标

在 `90884c27` 的整轮验收中，Firefox 展开资料来源时等待手册按钮超时。同一提交原样重跑该文件，2/2 通过。复查发现测试在一次拖出取消之后，第二次仍点击第一次测出的屏幕坐标。将两次动作之间的浏览器从 1366 像素拉宽到 1920 像素，旧坐标稳定错过折叠栏，复现同样的超时。原全量运行没有记录鼠标按下位置。

现在两次都以浏览器实际送达目标的原生按下事件为准，第二次按住后才让概览载入。验证仍要求目标已经移离鼠标、原位置松开后能打开手册，并能按身份读取具体段落。资料来源、工作概览和资料使用记录顺序联跑 4/4 通过，耗时 2 分 37 秒。[用例](../../../../../tests/community/dialogue-material-sources.test.mjs) · [原生按下核对](../../../../../tests/community/pointer-fixture.mjs)

## 从原回复核对员工保存的团队稿

员工实际保存团队稿后，工作台在原回复下复用对象卡，显示资料名和版次。读过的资料仍从「来源」打开。平台用已确认的回复、执行记录和资料版本里的经办员工核对这次写入，只返回员工现在仍能读的团队稿。卡片列表只含版本、摘要和来源编号，打开时才读取正文。[平台查询](../../../../../packages/teloa/platform/src/domains/employee-dialogues/edited-materials.ts) · [工作台卡片](../../../../../packages/teloa/workbench/src/client/library/DialogueMaterialEdits.tsx)

固定版 DSH 在团队 Node 上将团队稿从第 1 版改到第 2 版，首次回执丢失后重送。平台只保存一次，原件仍为第 1 版。断开该 Node，用窄屏 Firefox 打开原回复。返回另一执行编号时，右栏收起正文；本人点「重试」后能读到第 2 版并进入该员工的资料页。撤回员工读权后，列表为空，直接读这条详情返回 404。这个入口保留回复与版本的关联，工具行的逐调用定位另按[对象回执清单](conversation-object-receipts.md)验收。[真实 DSH 和浏览器用例](../../../../../tests/community/employee-dialogues.test.mjs) · [平台连入团队 Node](../../../../../tests/community/listening-employee-dialogue.test.mjs)

2026-11-28，在同一构建联跑员工对话、监听 Node、交办卡、草稿卡及资料来源。与另一套全量回归同时运行时，10 项中有 5 项浏览器等待超时。停止重叠运行后，从头串行重跑同一组用例，10/10 通过，用时 3 分 40 秒，零跳过、零取消。另核对本人另存团队第 3 版后原卡消失，以及员工退出并重新加入项目后仍无法通过旧卡读回正文。

## 从原工具行核对改稿

固定版 DSH 在同一轮先读资料，再修改团队稿。第二次调用获得平台保存的版本及摘要后，Teloa Node 随这次调用的成功回执交付引用。工作台展开原工具行和打开回复末尾的卡片，均可看到同一版正文。平台从正式回复、员工实际写入的团队版、当前采用版本和现行读权核对对象。没有唯一匹配的调用时，已确认的回复仍可保留资料卡。[协议与旧连接](../../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#主聊里的工具调用回执) · [平台取数](../../../../../packages/teloa/platform/src/domains/employee-dialogues/edited-materials.ts)

2026-11-28，真实 DSH 在首次写入回执丢失后仍只保存第 2 版。团队 Node 离线后，390 像素宽的 Firefox 展开第 2 次调用、查看正文、回到回复末尾并重新打开资料。撤销员工读权后，再展开原工具组仍可见调用状态，两个入口的资料卡均已撤下，原详情地址返回 404。父用例及浏览器子用例 2/2 通过，增加撤权后重新展开工具组的断言后再次 2/2 通过，耗时 24 秒。此前浏览器导航或等待工具组超时；本次浏览器直连隔离测试服务，收到对应执行的工具列表后再操作。[真实引擎及浏览器](../../../../../tests/community/employee-dialogues.test.mjs)

顺序运行工具回执、协议版本和监听团队 Node 三份测试，13/13 通过。覆盖两次同名调用逆序返回、矛盾结果撤下引用，以及版本 11 暂存、版本 12 可交付。监听团队 Node 后续单独复验 1/1 通过：即使该 Node 声称改的是另一份私有资料，工作台工具列表也读不到其编号，实际团队稿仍可从回复查阅。[回执匹配](../../../../../tests/community/tool-activity.test.mjs) · [降级恢复](../../../../../tests/community/node-protocol-versions.test.mjs) · [另一资料的错误回执](../../../../../tests/community/listening-employee-dialogue.test.mjs)

### 后台重读时保留原工具行的焦点

2026-12-01，在 390 像素宽的 Firefox 中聚焦团队改稿卡，发布实际工作更新并暂扣新版回执。原发行构建收起卡片时焦点离开原工具行。改稿卡现在与项目回执共用原工具行的焦点处理。卡片待核对时先收起并把焦点还给该次调用，读回后可按 Tab 找回原卡，按 Enter 展开同一版团队稿。[工具行](../../../../../packages/teloa/workbench/src/client/conversation/tool-activity/ChatToolGroup.tsx) · [改稿浏览器用例](../../../../../tests/community/employee-dialogues.test.mjs)

macOS 重建工作台后，按下列命令核对改稿及两种 Node 连接方向的项目回执，包含浏览器子用例共 4/4 通过，零失败、取消或跳过，用时 135.1 秒。工作台类型检查、生产构建与 53 项来源和前后截图检查通过，仓库用例 25/25 通过。[项目回执及原焦点](../../../../../tests/community/project-milestone-node.test.mjs)

独立 Ubuntu arm64 从冻结源码打入同一处工作台改动和浏览器用例，核对两个文件的摘要。离线安装固定依赖、重新构建并通过工作台类型检查。以下同一组测试 4/4 通过，用时 99.9 秒，零失败、取消或跳过。

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  --test-name-pattern 'pinned DSH|Firefox opens the saved edition|the project lead uses fixed reports' \
  tests/community/employee-dialogues.test.mjs tests/community/project-milestone-node.test.mjs
```

### 两页回执给出不同版本时重试

2026-12-01，固定版 DSH 将合成团队资料写成第 2 版后停掉 Node。Firefox 先读取真实回执，再让下一页重复交付同一执行、工具位置和资料号，版本却为第 3 版。以 `ea2c21a3` 工作台复现，原浏览器用例等待结果异常提示超时，退出码 1。

工作台比较同一工具位置的两份回执。完全相同的重复记录仍只显示一次。记录不一致时收起资料卡，保留原工具行状态，并提供只读重试。恢复正常响应后，可用键盘从原工具行再次打开第 2 版，读取时不重新运行员工工具。用例还核对撤回员工读权后资料卡消失且原地址返回 404。[原工具行规范](../specs/workbench-page-parity/spec.md#scenario-从员工改稿的原工具行打开固定版本) · [工作台核对](../../../../../packages/teloa/workbench/src/client/library/DialogueMaterialEdits.tsx) · [浏览器用例](../../../../../tests/community/employee-dialogues.test.mjs)

独立 Ubuntu 从冻结源码应用同一补丁，离线按锁安装并重建。两端的 701 个工作台文件路径和 SHA-256 逐一吻合。Ubuntu 运行 `node --test --test-concurrency=1 --test-reporter=tap --test-name-pattern='pinned DSH uses the employee model' tests/community/employee-dialogues.test.mjs`，父用例与 Firefox 子用例 2/2 通过，零失败、取消或跳过，用时 28.3 秒，退出码 0。

macOS 用 `pnpm --filter @teloa/workbench typecheck`、`pnpm build:workbench` 重建，再以 `node --test --test-concurrency=1 --test-reporter=tap tests/community/{employee-dialogues,tool-activity,conversation-task-cards}.test.mjs` 联跑，共 13/13 通过，零失败、取消或跳过，用时 192.7 秒，退出码 0。固定 DSH 源码、53 行前后截图和 66 处注册的清册检查通过。本次复验限上述用例与构建。整轮旧候选仍保留各自结果。

## 在原回复重试并读全片段

2026-11-29，从一个项目员工的真实回复打开同一版本的 66 个已交付片段。让详情的第一页提前结束后，原工作台直接显示了前 16 段。另让原对话的来源清单返回 503，原消息下也找不到错误提示或重试入口。

当前工作台按原回复所列的资料版本和片段起止位置核对详情。第一页提前结束，或返回全部页但把一个片段重复交付、漏掉另一个时，正文收起。用键盘在原位置重试，平台返回完整五页，工作台按原文顺序显示 66 段。同一浏览器保持抽屉打开，移除员工的项目成员资格后，正文收起，详情接口返回 404。来源清单暂不可用时可在原对话重读；从资料库搜索打开的片段也可从原抽屉重试。[对话来源及项目成员资格](../../../../../tests/community/dialogue-material-sources.test.mjs) · [搜索命中的固定版片段](../../../../../tests/community/material-search-excerpts.test.mjs)

从各自构建的工作台联跑上述两份用例，macOS 通过 3/3（112 秒），独立 Ubuntu arm64 通过 3/3（76 秒）。随后在重复片段的断言中明确等待最后一页回执，单独重跑该场景，两端各通过 1/1。

## 直接打开旧引用时核对对话历史

2026-11-30，将另一段回复的引用链接带到已确认没有消息的员工对话。修复前，Firefox 已显示空对话，原文右栏仍停在加载状态。修复后，工作台在消息历史确认后显示来源不可用，正文为空。关闭右栏后仍留在选中的对话，平台历史保持为空。[浏览器用例](../../../../../tests/community/dialogue-material-sources.test.mjs) · [引用状态](../../../../../packages/teloa/workbench/src/client/conversation/DialogueMaterialSources.tsx)

在窄屏 Firefox 刷新含 66 段片段的有效链接，让来源清单持续返回 503，直到本人按 Enter 激活右栏的「重试」。正文在失败期间收起。重试在同一链接读回完整片段，随后撤回项目成员资格，原入口再次收起正文。[来源清单与实际读权](../../../../../tests/community/dialogue-material-sources.test.mjs)

在 macOS 重建工作台，顺序运行对话资料来源、资料检索片段和版本使用记录三份测试。4/4 通过，零跳过，耗时 124 秒。工作台类型检查、质量检查和 OpenSpec 严格校验通过。[检索片段](../../../../../tests/community/material-search-excerpts.test.mjs) · [版本使用记录](../../../../../tests/community/material-usage.test.mjs)
