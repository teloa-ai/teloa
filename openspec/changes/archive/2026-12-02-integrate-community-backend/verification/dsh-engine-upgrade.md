# R07 · 在同一平台上更换 DSH

2026-11-29，从签署提交 `296074cf` 在独立 Ubuntu arm64 仅检出新包，离线安装冻结依赖并构建。单独准备使用 `0.2.1-rc.3` 的 Node 适配器，让它接替 `0.2.1-rc.2`，沿用运行中的同一平台、工作台、配对和原生会话。候选引擎接续了发行引擎留下的失败输入。私人助手文件操作和无工具侧聊也通过核对。两个测试文件共 3/3 通过，零跳过，用时 127 秒。该核对使用合成模型服务。[跨版本契约](../../../../../tests/community/engine-upgrade/compare.mjs) · [助手与侧聊](../../../../../tests/community/personal-environment-tools.test.mjs)

检验 [A1 的升级约定](../../../../../docs/architecture/foundation/a1-platform-host.md#如何验收一次-dsh-升级)。这次只更换 Node 使用的 DSH 依赖。两个版本连接同一个已登录的平台进程，共用原配对、Node 日志和原生会话目录。工作台 HTML 与实际返回的 JavaScript 入口按顺序计算 SHA-256。

| Node 适配器                     | 实际报告的 DSH | 同一工作台的摘要                                                   |
| ------------------------------- | -------------- | ------------------------------------------------------------------ |
| `@teloa/node-dsh-adapter@0.1.0` | `0.2.1-rc.2`   | `86426546ac8ad8ef6146c1b6606a2c67f130cf9b8e6e4229a6133f5195327773` |
| `@teloa/node-dsh-adapter@0.1.0` | `0.2.1-rc.3`   | 同上                                                               |

1. 两次连接都通过原配对握手。组件页在连接时读到本次实际安装的版本，断开后显示上次报告已经离线。
2. 本机合成模型在第一轮收到随机设备收据号，回答保存成功。换到第二版后，本人在同一对话中请助手核对上一条收据。模型实际收到的历史包含原号码，第二轮用户输入不含该号码。Node 两次上报相同的原生会话号。
3. 同一条工作台 SSE 订阅读到两个版本的实际回复。每次断开 Node 后，平台仍能从业务库逐条返回相同的消息、编号和正文。
4. 每个版本分别验证两个合成工具请求。批准后只写入目标一次，由 Node 独立读回收据。批准后、发出许可前撤回，原执行取消，目标写入次数为零。

发行基线仍是 [DSH rc.2](../../../../../config/dsh-baseline.json)。测试单独安装 rc.3，候选锁文件记录的 DSH 包均为该精确版本。此次候选锁文件 SHA-256 为 `dcd3c0517ae719a30df8e436bcdf26e10578a0b29ad2e3bcc6119732dfba871f`。候选包安装有 peer 依赖提示，上述场景在两次独立安装中均通过。是否把候选版升为发行基线，以及未覆盖的扩展组合，仍由下一次升级单独验证。

## 2026-11-29 · 发行 CI 对照

社区版 CI 的 `community DSH upgrade` 作业在只检出九个新包的工作区构建，使用项目固定的发行引擎和单独安装的候选引擎。它同时运行两版引擎的对照和私人环境工具的 Firefox 用例。候选依赖写入本次作业的临时目录，退出时回收。[CI 工作流](../../../../../.github/workflows/ci.yml)

在 macOS 上从 `ed7dcc92` 的产品源码执行该作业的命令，3/3 通过，零跳过。两次 Node 连接均报告平台 `0.1.0`，工作台 HTML 与 JavaScript 入口的组合摘要均为 `7a21a92572403129e44a76d1fa8515140d803d3b7cd685b63669fcd20533d2f8`。候选引擎接续了发行引擎写下的失败输入，Firefox 也从原对话读到了升级前的 Shell 详情。候选安装有 peer 依赖提示。作业结束后核对了临时目录已清除，仓库中的发行锁、DSH 基线和适配器清单与提交一致。托管作业的实际结果随候选提交核对。

另从签署提交 `a6214e83` 单独克隆，只检出 `packages/teloa/` 的九个新包，按冻结锁离线安装。直接提取该提交 CI 中的脚本执行，候选依赖使用独立临时目录。3/3 通过，用时 41.2 秒，工作台摘要与上次一致。执行完核对 Git 工作树干净，临时目录为空。仓库测试入口、分片及文档路径检查 8/8 通过。从分支起点 `0a13f393` 检查该提交的 3,163 个变更文件，`pnpm check:quality --base 0a13f393` 通过。

## 复验

从工作树根目录运行，需使用项目规定的 Node、pnpm、测试 PostgreSQL 容器和已构建的工作台。准备候选包时从 npm 读取公开依赖。模型请求只发往本机的测试服务。

```sh
pnpm build:community-native
candidate_adapter="$(node tests/community/engine-upgrade/prepare.mjs 0.2.1-rc.3)"
TELOA_DSH_CANDIDATE_ADAPTER="$candidate_adapter" node --test tests/community/engine-upgrade/compare.mjs
```

测试准备脚本把适配器的同一份编译产物和协议包复制到独立临时工作区，仅在该工作区安装候选依赖。[准备候选包](../../../../../tests/community/engine-upgrade/prepare.mjs) · [两版对照](../../../../../tests/community/engine-upgrade/compare.mjs)

2026-11-30，在 `8cb6055f` 运行源码上用离线缓存另行准备 `0.2.1-rc.3`，串行运行 `engine-upgrade/compare.mjs` 和 `personal-environment-tools.test.mjs`。macOS 通过 3/3，零跳过，用时约 69 秒。发行引擎 `0.2.1-rc.2` 与候选引擎 `0.2.1-rc.3` 连接同一平台 `0.1.0`，工作台摘要均为 `169a864e79a86c60050ee01f521d967dd06d4ae510bc478d5a50f9d2e8faa081`。继续核对原配对、原生会话接续以及选定目录内的文件操作和无工具侧聊。候选单独安装时出现 peer 依赖提示。[引擎对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [工作台用例](../../../../../tests/community/personal-environment-tools.test.mjs)

## 已开始生成时停止

补齐 C02 停止入口后，固定新平台重新对照两版 DSH。这次工作台 HTML 和 JavaScript 入口的组合摘要均为 `08b836054e178f0151adea3f4298cd9e693933bfaa10cd081bf3d524fc81399b`。每版各开一段独立对话，在模型仍保持响应连接时请求停止。原生驱动退出，模型连接关闭，平台收回临时输出并记录原执行已取消。此前的握手、已批准和已撤回工具调用、原生会话接续、平台历史、SSE 测项也同时重跑通过。[对话停止验收](../../2026-12-02-migrate-workbench-interface/evidence/conversation-stop.md)

## 两个引擎版本的文件读取回执

2026-11-27，先用发行版 `0.2.1-rc.2`，再用候选版 `0.2.1-rc.3` 连入同一个平台。每轮在已选目录新建一份文件，文件名和正文各自随机生成。本机合成模型发起一次 `read`，收到工具送回的本轮正文才给出预期回答。切到候选版后，同一对话还读到了上一轮的收据号。[两版对照用例](../../../../../tests/community/engine-upgrade/compare.mjs)

两轮均在原工作台的 SSE 订阅收到本次执行的工具更新。平台按原输入消息返回一项成功的 `read` 回执，逐字段核对了消息号、执行号、调用序号、分组、工具和状态。两次断开 Node 后，平台都能返回此前各轮的原回执。测试核对了返回值的全部字段，文件名和正文只用于 Node 与本机测试模型之间的核验。[工作台对回执的显示](../../2026-12-02-migrate-workbench-interface/evidence/tool-process-outcomes.md)

上述复验命令通过，1/1，用时 18.3 秒。两个版本实际返回的工作台组合摘要均为 `c8a201db25f814f60f7210bf57a280663681fc6f3e905814823787523a0e5369`。批准、撤回、停止和接续在同一进程中一并通过。候选版仅用于此次对照，发行版本见[固定基线](../../../../../config/dsh-baseline.json)。

2026-11-27，在 `7aecb14b` 的同一平台进程复验。用本机已有的依赖准备候选适配器，两个真实 DSH 分别报告 `0.2.1-rc.2` 与 `0.2.1-rc.3`，本轮的工作台组合摘要同为 `ced206936207628e0273bbdfd1c05c147b9c95f908fbe2f9e6f878256bf0db66`。原会话、SSE 工具回执、撤回或批准各一次、停止与后续消息的用例 1/1 通过，用时 20.3 秒。[实际引擎对比](../../../../../tests/community/engine-upgrade/compare.mjs)

## 升级前中断，升级后接续

2026-11-27，按 `254a75b1` 的 Node 适配器产物分别安装固定版 `0.2.1-rc.2` 和候选版 `0.2.1-rc.3`。候选依赖全部从本机缓存安装，模型使用本机合成响应。两个 Node 依次接入同一平台，工作台入口组合摘要均为 `61f1f8b691b5f37f0ad64442dd3090823d7c448750bda84eb540159c6231216a`。

在两版原生驱动之间另测一次失败的清单问答。固定版记录原输入及其历史摘要。候选版打开同一份持久化会话，核对出相同摘要；两次同时要求接续，模型收到一次新请求。原提问和接续指令各只出现一次，摘要被替换或已经用过时，模型请求数不增加。[升级前后共用的接续用例](../../../../../tests/community/engine-upgrade/continuation-contract.mjs)

两版的同平台联验和跨版接续共 2/2 通过，耗时 24.1 秒。固定版的接续、配对重连及文件副作用三项另跑 3/3 通过，耗时 22.5 秒。此次接续核对的是原生驱动与保存的真实历史。正式工作台按钮的接入状态见[原控件迁移记录](../../2026-12-02-migrate-workbench-interface/evidence/manual-continuation.md)。

2026-11-28，重新准备候选适配器后运行同一组对照，2/2 通过，耗时 29.2 秒。固定版和候选版分别报告 `0.2.1-rc.2` 和 `0.2.1-rc.3`，共用的平台版本为 `0.1.0`，工作台组合摘要均为 `ef9b9b874dc7d2b91dfcb1820c5b11e7f13dddf4401358700cc7463c6ffae51a`。候选版从固定版留下的记录接续了同一次失败输入。[两版真实引擎的对照](../../../../../tests/community/engine-upgrade/compare.mjs)

2026-11-29，在 `62f73dc1` 对应的工作台构建上重新准备候选适配器并切换两个真实引擎。同一平台 `0.1.0` 服务的工作台入口组合摘要均为 `85b119383cf19fd98947a2d91f2c64204be543925d9c8c02b544143cf495b756`。固定 DSH `0.2.1-rc.2` 与候选 `0.2.1-rc.3` 的对照及跨版本接续通过，连同私人助手文件工具与无工具侧聊共 3/3 通过，零跳过，用时 33.6 秒。模型端点使用回环合成服务。[发行工作流的对照用例](../../../../../tests/community/engine-upgrade/compare.mjs)

2026-11-30，从 `af2611c4` 构建，候选适配器依赖从缓存离线安装。`0.2.1-rc.2` 与 `0.2.1-rc.3` 共用平台 `0.1.0`，实际工作台入口组合摘要均为 `fdac86360e8a0ab6da05cb138490f0ec220489ab3655fcf8d636d21eae05ce37`。原会话、跨版接续和私人助手文件工具及无工具侧聊合计 3/3 通过，零跳过，用时约 77 秒。[同一平台的两版对照](../../../../../tests/community/engine-upgrade/compare.mjs)

同日从 `4023ec56` 的独立构建重新准备候选适配器。在 macOS 串行运行两版 DSH 对照及私人执行环境用例，3/3 通过，零跳过，用时 88 秒。固定版 `0.2.1-rc.2` 和候选版 `0.2.1-rc.3` 保持同一平台、工作台、配对身份和原生对话。候选依赖全部从缓存取得，安装时仍有 peer 依赖提示。[实际对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [私人环境与侧聊](../../../../../tests/community/personal-environment-tools.test.mjs)

## 1f13adbb 的引擎和协议对照

2026-11-30，离线构建签署提交 `1f13adbb`，用本机缓存准备候选适配器。固定版 `0.2.1-rc.2` 与候选版 `0.2.1-rc.3` 依次接入平台 `0.1.0`，两次实际访问的工作台摘要均为 `f959e5eb09bbbe887a024e229b9f984436f2062b7a0c4624df0f2950e07f1e34`。候选引擎接续了原生会话和固定版留下的失败输入，私人执行环境用例核对原文件、选定目录和无工具侧聊。[两版引擎的实际对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [私人执行环境](../../../../../tests/community/personal-environment-tools.test.mjs)

串行联跑两版对照、私人执行环境和 Node 协议兼容三份测试，含子用例共 11/11 通过，零跳过，用时 51.0 秒。协议回退会保留尚未收到确认的原工具回执，资料版本事件要等原回执确认后才移除。候选依赖安装报出 peer 依赖提示。[协议兼容用例](../../../../../tests/community/node-protocol-versions.test.mjs)

## 2bb63756 的独立对照

2026-11-30，在 macOS 和独立 Ubuntu arm64 用 `2bb63756` 平台、工作台、实际 Node 和候选适配器运行同样三份测试。`0.2.1-rc.2` 与 `0.2.1-rc.3` 在两端都通过引擎切换与失败输入接续，读取到平台 `0.1.0` 及同一工作台摘要 `1b27c8e26c154e2bbe656244e901063eef346c04fcdef35f7b8a7b5e9edfd2f2`。macOS 11/11 通过，Ubuntu 10/11 通过，零跳过。Ubuntu 唯一失败发生在跨版切换前的私人 Shell 下一页。单跑有 200 回执且能读到最后一页。另行控制工具记录刷新时序复现了同一超时，详情见[原工具行的浏览器核对](../../2026-12-02-migrate-workbench-interface/evidence/tool-process-outcomes.md)。

## f71fa554 平台主动连接时的引擎切换

用 `f71fa554` 的平台和工作台构建补测反向 WS。平台先连接运行 `0.2.1-rc.2` 的监听 Node，再连接使用相同配对、日志和原生会话目录的 `0.2.1-rc.3`。第二轮实际读到第一轮的合成收据，并另读一份本轮文件。原生会话号一致，两轮的成功工具回执、实时回复和离线历史均能按原编号读取。在相同连接方向逐版验证批准后写入一次、撤权后零写入、生成途中停止且只保留原提问。平台 HTTP 服务没有收到 Node 向 `/node/` 回调的请求。[两种连接方向的同一套用例](../../../../../tests/community/engine-upgrade/compare.mjs)

macOS 与独立 Ubuntu 在两个连接方向分别收到相同的工作台入口摘要 `265c61498bc744d674eb58348c80093007ff78070b418bfbdcb4da3b018e8334`。候选仅从离线缓存安装到临时目录，安装报告有 peer 依赖提示。CI 现有的引擎对照命令会同时运行两个方向。

## 0898908f 的双向连接与独立工作台

2026-11-30，在 macOS 从核对后的 `0898908f` 归档构建。用离线缓存另行安装候选适配器，保留发行锁。运行 `engine-upgrade/compare.mjs`、`personal-environment-tools.test.mjs` 和 `workbench-login.test.mjs`，合计 5/5 通过，零跳过，用时 98.1 秒。

发行版 DSH `0.2.1-rc.2` 和候选版 `0.2.1-rc.3` 分别用两种方向连入同一个平台 `0.1.0`，共用已配对环境和原生会话。四次从实际平台端口读取的工作台入口摘要均为 `e3e2aeb46fcc786dcf73bb434f6a6fa9358d71482ef1fd197d931585e0a2c65f`。对照还核对了失败输入接续、本地合成文件及无工具侧聊。随后从不安装 DSH 或 Node 的独立平台包登录，依次访问 11 个工作台视图。[引擎对照用例](../../../../../tests/community/engine-upgrade/compare.mjs) · [独立登录用例](../../../../../tests/community/workbench-login.test.mjs) · [同批契约复验](pre-release-review.md#0898908f-的独立契约与仓库复验)

串行运行引擎对照、私人执行环境和协议兼容三个文件，macOS 与 Ubuntu 各通过 12/12，零跳过，分别用时约 128 秒和 133 秒。已核对运行前后的发行基线与 pnpm 锁文件相同。[私人执行环境](../../../../../tests/community/personal-environment-tools.test.mjs) · [协议兼容](../../../../../tests/community/node-protocol-versions.test.mjs)

## 389f0979 的引擎与平台复验

2026-12-01，从 `389f0979` 的冻结归档构建。使用本机离线缓存为候选适配器单独安装 `0.2.1-rc.3`。macOS 串行运行引擎对照、私人执行环境与 Node 协议兼容，12/12 通过，零跳过，用时 67.0 秒。两种连接方向下，`0.2.1-rc.2` 和 `0.2.1-rc.3` 共用原平台及原生会话。四次经平台实际读取的工作台入口摘要均为 `dd3585ba8e2cf49f84a113ee0517e2199d01b22e2b453ab7f8ae55ac1ae8a062`。测试前后锁文件摘要一致，候选安装保留 peer 依赖提示。[发行候选](community-source-package.md#389f0979-的员工工具授权候选) · [两版实测](../../../../../tests/community/engine-upgrade/compare.mjs)

独立 Ubuntu arm64 使用同版产品源码的 `687ae3df` 冻结构建，从离线缓存另行准备候选适配器，串行执行同三份测试。12/12 通过，零跳过，用时 71.3 秒，两个连接方向和两个引擎版本读到的工作台入口摘要均与 macOS 一致。运行前后的发行锁文件摘要一致，结束后回收临时候选依赖目录。[私人执行环境](../../../../../tests/community/personal-environment-tools.test.mjs) · [协议兼容](../../../../../tests/community/node-protocol-versions.test.mjs)

## 0c0e1b4d 的协议 18 复验

2026-12-01，使用含受管脚本回执的 `0c0e1b4d` 产品源码构建平台、Node 和工作台，工作台与同提交的发行源码包构建逐文件一致。macOS 从离线缓存另装候选 DSH `0.2.1-rc.3`，保留发行基线 `0.2.1-rc.2`。同一平台以两种连接方向分别接入两版 DSH，四次实际读取的工作台入口组合 SHA-256 均为 `2ed4dedaee345064ffc39e0c43a9f5925639e46fb12a7e41eee29e8bfa150611`。引擎对照、私人环境工具和协议回退共 12/12 通过，无跳过，用时 66.7 秒。候选依赖安装仍有 peer 依赖提示。[同版源码包](community-source-package.md#0c0e1b4d-的受管脚本回执候选)

独立 Ubuntu arm64 核验构建产物摘要后运行同一组三份测试。两种方向、两个 DSH 版本读到的实际工作台入口摘要均与 macOS 一致，12/12 通过，无跳过，用时 81.2 秒。候选依赖用独立离线缓存安装，未变更发行锁文件。

## a7667f3b 的协议 19 复验

2026-12-01，macOS 使用 `a7667f3b` 源码包产物，从离线缓存把候选 DSH `0.2.1-rc.3` 单独装进临时适配器，保留正式包的 `0.2.1-rc.2`。分别验证两种连接方向。每次使用同一个平台 `0.1.0` 进程依次接入两版引擎，共用该次试验的原配对及原生会话。四次实际读取的工作台入口组合 SHA-256 均为 `1dcf01cfc76816cb77261f9ee84a3ed42ba516f45bfab3518a849e067f368177`。候选引擎读回发行引擎保存的原输入并接续失败的执行。

引擎对照、私人环境文件与无工具侧聊、Node 协议版本联跑 13/13 通过，用时 117.9 秒，零失败、取消或跳过。包括项目回执在协议 19 降到 18 后保留原事件，直到原确认到达。候选安装保留 peer 依赖提示。平台与 Node 的实际镜像依赖也分别核对。[发行包及依赖](community-source-package.md#a7667f3b-的项目工具回执候选) · [引擎用例](../../../../../tests/community/engine-upgrade/compare.mjs) · [协议用例](../../../../../tests/community/node-protocol-versions.test.mjs)

## cf92ae44 的两版引擎复验

2026-12-01，在 macOS 用冻结源码构建平台 `0.1.0`、Node 和工作台，从离线缓存安装独立的候选 DSH `0.2.1-rc.3` 适配器，保留发行锁定的 `0.2.1-rc.2`。两种连接方向各接入两版真实引擎，四次实际读取的工作台入口组合 SHA-256 均为 `f54fab23d78c93a59773ea6b79df0e6e26be0e67daf49b03a7673698ab35a9e5`。核对同一平台与原生会话接续、候选引擎恢复已落盘的失败输入、私人环境文件操作及无工具侧聊。使用本地合成模型响应。串行测试包含 3 个顶层用例和 1 个子用例，4/4 通过，零跳过或取消，用时 144.2 秒。候选依赖安装仍有 peer 依赖提示。此轮引擎对照在 macOS 执行。[引擎用例](../../../../../tests/community/engine-upgrade/compare.mjs) · [同一正式发行包](community-source-package.md#cf92ae44-的发行包复验)

## 7e81277a 的引擎与协议复验

2026-12-01，从 macOS 的 `7e81277a` 冻结检出离线安装候选适配器，串行运行 `engine-upgrade/compare.mjs`、`personal-environment-tools.test.mjs` 和 `node-protocol-versions.test.mjs`。共 13 项通过，零失败、取消或跳过，退出码 0，用时 315.9 秒。两版 DSH 在两种连接方向均读取平台 `0.1.0` 和同一个工作台入口组合摘要 `f54fab23d78c93a59773ea6b79df0e6e26be0e67daf49b03a7673698ab35a9e5`。同一原生会话接续、合成审批及撤权、文件操作、无工具侧聊和协议降级后原回执补交一并通过。候选安装有 peer 依赖提示，运行前后冻结锁文件和 DSH 基线的摘要相同。[对照用例](../../../../../tests/community/engine-upgrade/compare.mjs) · [兼容用例](../../../../../tests/community/node-protocol-versions.test.mjs) · [正式发行候选](release-7e81277a.md)

## a23fa69f 的独立 Ubuntu 复验

2026-12-01，在独立 Ubuntu 26.04.1 arm64 校验签署源码归档、正式源码包及 701 个工作台构建文件。以 `prepare.mjs 0.2.1-rc.3` 单独准备候选适配器。候选安装有 peer 依赖提示，其锁文件 SHA-256 为 `c8ea52b6d203f2837b82f5013b66365f2f74f58a8da21935bfc10359e4c07f18`。发行锁和 DSH 基线与签署源码逐字节一致。

固定 `0.2.1-rc.2` 和候选 `0.2.1-rc.3` 分别由平台和 Node 主动连接。各次切换沿用原配对和原生会话。四次经平台 `0.1.0` 实际读取的工作台入口组合 SHA-256 同为 `d7c4ea9c2eeb4d1ca5a1045230c91d1b5b084461ae987ff33b2710169196c77c`。核对流式输出、合成批准和撤权、正常会话接续，以及候选引擎接续固定版已落盘的失败输入。另验私人执行环境的文件操作和无工具侧聊。共 4/4 通过，含 3 个顶层用例和 1 个子用例，零失败、取消或跳过，用时 159.0 秒。模型端点为本机合成服务。[对照用例](../../../../../tests/community/engine-upgrade/compare.mjs) · [私人执行环境](../../../../../tests/community/personal-environment-tools.test.mjs) · [正式发行验收](release-a23fa69f.md)

## ea2c21a3 的独立 Ubuntu 复验

2026-12-01，从 [ea2c21a3 的冻结构建](release-ea2c21a3.md)用缓存离线准备独立的 `0.2.1-rc.3` 适配器。安装完成，有 peer 依赖提示。其锁文件 SHA-256 为 `c8ea52b6d203f2837b82f5013b66365f2f74f58a8da21935bfc10359e4c07f18`。运行 `engine-upgrade/compare.mjs` 和 `personal-environment-tools.test.mjs` 前后，发行依赖锁和 DSH 基线的 SHA-256 吻合。

在同一平台 `0.1.0` 中，各由平台和 Node 主动连接一次固定 `0.2.1-rc.2` 与候选 `0.2.1-rc.3`。四次均读取到同一工作台入口组合 SHA-256 `8c6b980dd2dcd1e48f6b8e09aabe20ff9bc6477761c99634bfe2b5f19f09ae90`。平台和原生会话保持原编号，含回复、合成批准、模型故障后接续、私人环境文件及无工具侧聊共 4/4 通过，零失败、取消或跳过，用时 150.0 秒，退出码 0。[引擎对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [私人环境](../../../../../tests/community/personal-environment-tools.test.mjs)

## edfbb291 的两版引擎复验

2026-12-01，从 [edfbb291 冻结构建](release-edfbb291.md)在 macOS 准备独立的 `0.2.1-rc.3` 适配器。依赖安装报告复用 561 项、下载 2 项及 peer 依赖提示。准备候选适配器前后，发行锁文件与 DSH 基线的 SHA-256 分别保持一致。

串行运行 `tests/community/engine-upgrade/compare.mjs` 和 `tests/community/personal-environment-tools.test.mjs`，4/4 通过，零失败、取消或跳过，用时 81.0 秒，退出码 0。平台主动连接和 Node 主动连接各切换一次 `0.2.1-rc.2` 与 `0.2.1-rc.3`，四次均在同一平台 `0.1.0` 读取到工作台组合摘要 `9e699d29cdec339c352650382578a6cd92608db9b4183215cd86c02dfe54126f`。原生会话接续、失败输入恢复、私人环境文件和无工具侧聊一并核对。模型请求发往本地合成服务。[引擎对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [私人环境](../../../../../tests/community/personal-environment-tools.test.mjs)

## 4905d9f5 的平台独立启动

2026-12-01，从 `4905d9f5` 的冻结 Git 归档使用 `pnpm --offline --filter @teloa/platform deploy --legacy --prod <独立目录>` 准备平台运行目录，另外复制同次构建的工作台。运行目录内是上游 `cordis@3.18.1`，Teloa 协议、SDK、来源客户端和 Cordis 均解析到该目录内。实际依赖目录未出现 DSH、dsh-context、Teloa Node 或 Node 的 DSH 适配包。[平台发布包依赖](../../../../../packages/teloa/platform/package.json)

先由测试 Node 通过正式对话入口交付一轮合成消息。关闭该 Node 和原平台，用同一隔离数据库、原平台签名身份和独立运行目录的 `node lib/server.js serve` 启动新平台。Firefox 重新登录，通过公开接口和原对话深链分别读回两条消息的原正文。接口返回两条原消息编号，未登录读取返回 HTTP 401。工作台页面的请求均发往该平台。重启以后发生零次 Node 调用。

实测通过 1/1，零失败、取消或跳过，用例用时 14.5 秒，退出码 0。独立启动前曾用错误的测试签名身份运行，平台在开始监听前按设计拒绝启动。之后按已有身份完成核对。[平台启动入口](../../../../../packages/teloa/platform/src/server.ts) · [对话历史读取契约](../../../../../docs/architecture/entrypoints/d1-workbench-architecture.md)

## 4905d9f5 的双版本接续和离线协议

2026-12-01，在 macOS 使用同一签署 Git 归档的冻结构建。从本地缓存给独立候选目录准备 DSH `0.2.1-rc.3`，没有下载依赖，安装有 peer 依赖提示。候选锁文件的 SHA-256 为 `c0b5c7edb2d3924885190143add64c4415d3366aaf8d9b0e9b410a75016b830e`。验收前后核对发行锁文件和两份 DSH 基线配置的 SHA-256，均一致。

由平台和 Node 分别发起连接，每种方向先使用发行版 DSH `0.2.1-rc.2`，再切换候选版。四次从实际平台 `0.1.0` 读取工作台入口的组合 SHA-256 均为 `17ef465d2f26bb008fc50018817e2b6dc8511efd945c2033234d2e2825b1ad70`。候选版继续原生会话，接续发行版已落盘的失败输入。另核对私人环境文件写入、无工具侧聊、协议降级保留原回执及员工 SDK 契约。串行运行 `engine-upgrade/compare.mjs`、`personal-environment-tools.test.mjs`、`node-protocol-versions.test.mjs` 和 SDK 的 `employee-api.test.mjs`，16/16 通过，无失败、取消或跳过，用时 95.8 秒。模型使用本地合成响应。[两版 DSH 对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [协议版本核对](../../../../../tests/community/node-protocol-versions.test.mjs) · [员工 SDK](../../../../../packages/teloa/sdk/tests/employee-api.test.mjs)

独立 Ubuntu arm64 从同一 Git 归档运行 `node tests/community/run-node-offline.mjs`。用例先核实隔离环境没有 DSH 和模型凭据，再核对回执丢失后按原编号恢复、分段传输、只读来源采集与按原目标查回不确定的写入。5/5 通过，无失败、取消或跳过，用例用时 46.3 秒。两端脚本均退出 0。[离线协议驱动](../../../../../tests/community/run-node-offline.mjs)

## 6686e054 的引擎切换与平台独立运行

2026-12-02，macOS 从签署提交 `6686e054` 的 Git 归档离线准备 `0.2.1-rc.3` 的独立 Node 适配器。准备前后发行锁文件和两份 DSH 基线的摘要相同。由平台和 Node 分别发起连接，各方向依次接入 `0.2.1-rc.2` 与 `0.2.1-rc.3`。四次从实际平台 `0.1.0` 读取的工作台入口组合 SHA-256 均为 `7333b0dde5611b1e59764e74f26d802893c93d3496900e6ece4a3c9761945103`。沿用原配对，候选版接续固定版的会话和失败输入。一起复验私人环境、无工具侧聊、协议降级和员工 SDK，共 16/16 通过，无失败、取消或跳过，用时 89.7 秒。[两版 DSH 对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [协议版本核对](../../../../../tests/community/node-protocol-versions.test.mjs)

独立 Ubuntu 从同一 Git 归档使用 `pnpm --offline --filter @teloa/platform deploy --legacy --prod <独立目录>` 准备运行目录，内有上游 `cordis@3.18.1`、平台协议、SDK 和来源客户端。实际依赖目录中 DSH、dsh-context、Teloa Node 和其适配包为零。先经配对 Node 留下两条合成消息，再关闭 Node，使用同一数据库与签名身份从独立目录启动平台。匿名读取返回 401，Firefox 登录后经原深链读回原正文和消息编号，重启后 Node 调用为零。该用例 1/1 通过，用时 15.4 秒。同一主机另运行平台测试 8/8 通过，用时 49.4 秒。两组均零失败、取消或跳过。[平台运行入口](../../../../../packages/teloa/platform/src/server.ts) · [平台测试](../../../../../packages/teloa/platform/tests)

## 4f56b345 两版引擎与协议兼容 · 2026-12-02

在独立检出上，以同一平台和工作台分别接入 DSH `0.2.1-rc.2` 与 `0.2.1-rc.3`。两种连接方向均核对原配对、原生会话接续及相同的工作台入口摘要。运行引擎对照、私人执行环境和协议兼容用例共 14 项，14/14 通过，无失败、取消或跳过，用时 149.2 秒。候选引擎由独立离线依赖目录安装，发行锁文件在试验前后相同。模型端使用合成回复。[两版对照](../../../../../tests/community/engine-upgrade/compare.mjs) · [协议回退](../../../../../tests/community/node-protocol-versions.test.mjs)

同一 Node 运行源码另使用 DeepSeek 官方端点及发行固定版 DSH 核对两次合成消息。两轮均得到流式片段及匹配的最终回复，第二轮继续使用同一个原生会话。[官方端点用例](../../../../../tests/community/run-dsh-live.mjs)
