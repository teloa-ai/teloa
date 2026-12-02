# 6686e054 发行候选核验

2026-12-02，从签署提交 `6686e054` 生成 Git 归档和正式社区版源码包。与 [4905d9f5](release-4905d9f5.md) 逐文件比对，包内同为 1,873 个文件，仅三个工作台源码文件和发行清单变化。修复让缺少调用位置的项目回执能从原工具行重读。[对话回执验收](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md#摘要缺少调用位置时重读原工具行)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码归档     | `f7ab5da7efbead9ddb2a09e51f17308ac846d411bae90a8083ac88509ab264e0` |
| 正式社区版源码包 | `284503295385df153f48782f29fe4aa8d8633b08fa39dc5f35a149517051a2b0` |

macOS 和独立 Ubuntu arm64 分别在空目录核对归档摘要，从正式包离线执行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm -r --if-present run typecheck`，均退出 0。分别用包内 Dockerfile 重建平台镜像。Node、Worker 和工具执行器的构建输入与上一候选一致，先核对旧镜像 ID 后沿用。[发行打包入口](../../../../../scripts/release/community-package.mjs) · [正式验收命令](../../../../../.github/workflows/ci.yml)

| 平台构建机   | 平台镜像 ID 的 SHA-256                                             |
| ------------ | ------------------------------------------------------------------ |
| macOS arm64  | `82e4cdd34a17099ee14dac616bbe474706bb18264e05aeab87b32c609991e32e` |
| Ubuntu arm64 | `61499a32b12164f6d4806b41c0e1087d721ec44701270b240f06f1e111d3872c` |

两台机器分别比对 Git 归档构建、发行包构建和平台镜像内实际提供的 701 个工作台文件，路径与 SHA-256 全部一致，逐文件摘要表的 SHA-256 为 `284ce74b4fda64789d5de98ba737d0f78f6aaa2420077fd4d3dec731dbde6238`。两组各四个镜像在只读、禁网条件下核对 28 份许可与声明，全部通过。

## 开箱复验

两台机器的断网开箱均退出 0。数据库最初没有团队，目录缓存为空。随包示例显示三条虚构记录，看板数字为 1、1、0。按同一固定版另建的正式团队有零条记录、零个连接绑定。浏览器向外部发起零次请求。[断网开箱用例](../../../../../tests/community/example/release.mjs)

另在 Ubuntu 上用同一组发行镜像启动空安装，从 macOS Firefox 经 SSH 转发完成首次设密、打开示例和另建团队。第二个 390 像素宽的浏览器会话独立登录后看到同一个团队。正式团队的记录、来源和账号均为空。用例退出 0，已清除本次测试的容器、卷、网络和临时登录信息。[跨设备首次登录用例](../../../../../tests/community/server/first-use.mjs)

两台验收机从发行包分别运行 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>`。本机 pnpm 与本机 Compose 各通过一项，macOS 2/2 用时 284.8 秒，Ubuntu 2/2 用时 255.0 秒。无失败、取消或跳过。pnpm 覆盖宿主助手身份和两个团队重启恢复，Compose 覆盖从工作台核对、配对、使用及解除真实宿主。[安装测试入口](../../../../../tests/community/run-suite.mjs)

将服务器版本清单与两台验收机的本机 pnpm 和本机 Compose 对照。组件代码、工作台、Worker 程序、数据库结构和 Temporal 版本全部一致，运行比对退出 0。实际报告为社区版 `0.1.0`、PostgreSQL `16.15`、业务结构 `151`、Node 日志结构 `5`、Temporal Server `1.32.2`。[三种安装的运行版本比对](../../../../../tests/community/compare-release-modes.mjs)

macOS 用发行 Worker 镜像在只读、禁网条件下重放历史，5/5 通过，零失败、取消或跳过，用时 1.0 秒。[历史重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

两版 DSH 与同一平台和工作台联验 16/16 通过。独立 Ubuntu 的平台脱离 Node 启动，Firefox 可读已确认历史。[引擎切换与平台独立运行](dsh-engine-upgrade.md#6686e054-的引擎切换与平台独立运行)

## 安全运营闭环

独立 Ubuntu 从同一发行包串行运行 R05 的七个测试文件，10/10 通过，零失败、取消或跳过，用时 215.5 秒，退出码 0。用合成数据核对同包另建空团队、第二来源生效时间、网页交办与自动分诊归入同一调查、断线后按原目标查回工单、固定版本和看板下钻。另从 Firefox 导出后在空安装导入团队资源。[R05 场景及复验命令](../verification.md#r05-首个可用里程碑复核--2026-11-22) · [业务批准与原目标回查](../../../../../tests/community/work-actions.test.mjs)

## 冷备恢复

macOS 用同一发行包在独立源、目标安装执行 `node tests/community/recovery/acceptance.mjs --evidence <验收目录>`，退出 0。恢复 11 个卷和三个 PostgreSQL 数据库，核对了 70,016 字节的已确认正文、原生 DSH 会话、失败输入检查点、团队环境及已验收报告第 1 版。缺少原凭据主密钥时，读取受保护凭据返回 503。缺少归档文件时，部分恢复已回滚。

一项待批任务在恢复后由本人驳回，目标端没有写入。回执不确定的操作以原编号回查，目标端合计一次查询、一次写入和一条记录。已完成操作保持原记录，无额外写入。[冷备恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

独立 Ubuntu 使用同一候选的发行镜像重复冷备恢复，退出 0。除各次停写时刻外，恢复回执逐项一致。另在同一冻结检出运行 `node tests/community/run-node-offline.mjs`，无 DSH 或模型账号的协议与后台执行接入测试 5/5 通过，零失败、取消或跳过，用时 26.1 秒。[离线用例入口](../../../../../tests/community/run-node-offline.mjs)

独立 Ubuntu 在同一测试安装原地切换平台镜像 `4905d9f5 → 6686e054 → 4905d9f5 → 6686e054`。每步从实际 HTTP 响应计算工作台摘要，对应版本的前后摘要各自一致。数据库、Temporal、Worker、助手容器与卷保持原样，业务迁移连续到 `151`。逐步查回原消息、原生会话、文件摘要、报告及原批准回执，目标端未发生额外写入。随后运行冷备恢复，整体退出 0。[兼容程序切换断言](../../../../../tests/community/recovery/compatible-programs.mjs) · [业务原回执](../../../../../tests/community/recovery/acceptance.mjs)

## 受管工具环境

macOS 从同一冻结构建直接运行 `node deploy/community/check-tool-isolation.mjs`，退出 0。工具容器实际为 Linux arm64，用户号 `1000`，输入只读、临时区可写且网络关闭。测试资源清理已核对。[隔离检查入口](../../../../../deploy/community/check-tool-isolation.mjs)

随后按发行 CI 顺序，串行运行执行器包和社区执行器目录中的测试，45/45 通过，零失败、取消或跳过，用时 493.1 秒，退出 0。两种 Node 连接方向均核对了受管 CLI、本地 MCP 和已获准技能脚本的调用。失去容器启动回执时按原请求核对，撤权与输出过滤的场景亦通过。[执行器验收入口](../../../../../.github/workflows/ci.yml) · [受管技能调用](../../../../../tests/community/executor/skill-applications.test.mjs)

其后的 `pnpm test:background`、`pnpm test:team-environments` 和 `pnpm test:private-source` 均退出 0。批准后的合成写操作发生一次、回查一次，拒批、撤权和过期均无写入。助手和两支团队使用三个独立环境，同队共享测试文件，跨团队可见的文件数为零。只能由团队环境访问的来源在关闭网页后定时续采，从已确认游标提交。重连无额外采集，随后本人主动发起一次读取。[后台批准](../../../../../tests/community/background/acceptance.mjs) · [团队环境](../../../../../tests/community/team-containers.mjs) · [私有来源](../../../../../tests/community/private-source-containers.mjs)

## 工作台与外部交付

独立 Ubuntu 以正式解包目录为工作目录，对同一 Git 归档中的 SDK 员工接口及五个社区测试文件运行 `node --test --test-concurrency=1 --test-reporter=tap`。使用合成调用和合成回执，10/10 通过，零失败、取消或跳过，用时 125.7 秒，退出码 0。

- 外部调用方只能取回已公开的固定报告版本，按原请求找回追问回执，重复回调沿用原任务记录。[SDK](../../../../../packages/teloa/sdk/tests/employee-api.test.mjs) · [交付接口](../../../../../tests/community/external-employee-work.test.mjs) · [Firefox](../../../../../tests/community/external-employee-browser.test.mjs)
- 在原对话取回授权范围内的诊断副本。Node 离线时仍可核对已确认的事件元数据，取消后丢弃未完成的读取。[诊断用例](../../../../../tests/community/diagnostic-copy.test.mjs)
- 六个 Firefox 标签页共用一条 SSE，慢终端暂停接收时仍能核对原对话并批准工作。持有 SSE 的标签页关闭后，其余标签页只补到一份已确认回复和审批。终端流控测试中，平台测试进程 RSS 增量为 15,122,432 字节。[终端用例](../../../../../tests/community/interactive-terminal-browser.test.mjs) · [事件流重连用例](../../../../../tests/community/workbench-stream-recovery.test.mjs)

## 手机网页录音

在专用只读 Android 15 模拟器的 Chrome 上，用同一源码包内的工作台构建和本地 SenseVoice 进行录音。用例核对取消、切换对话、保留录音期间手动输入、真实转写回原草稿及编辑后发送。录音未写入平台执行附件。用例 1/1 通过，零失败、取消或跳过，用时 95.9 秒，测试及模拟器启动脚本均退出 0。[录音及平台回执断言](../../../../../tests/community/web-voice-browser.test.mjs)

## 工作台可访问性

macOS 在源码包构建上串行运行 `daily-work-keyboard`、`work-home` 和 `market-installation-languages`，4/4 通过，零失败、取消或跳过，用时 127.8 秒。五项日常工作从派活到验收全程使用键盘。十种语言的首页保留原输入框和空态，可从工作总览继续实际任务。已安装应用目录在十种语言均能用键盘刷新。[五项日常工作](../../../../../tests/community/daily-work-keyboard.test.mjs) · [首页](../../../../../tests/community/work-home.test.mjs) · [应用目录](../../../../../tests/community/market-installation-languages.test.mjs)

从同一发行包测量已登录首页到输入框接受首次有效按键，macOS Firefox、macOS Chrome、Ubuntu Firefox 的冷缓存中位数分别为 1,418、655 和 2,080 毫秒。18 个样本中最慢一次为 4,022 毫秒。[首屏样本与传输量](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-02--6686e054-正式包首页)

手机读屏首轮已打开原会话并读到回复。测试 PostgreSQL 连接收到 `57P01` 并终止，后续请求无法读取该会话的团队和环境。测试等候「新建任务」超时，未进入第一次操作。测试退出 1，原结果保留。[手机读屏的操作条件](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md)

复跑沿用同一源码包、五项操作和原断言，使用 Testcontainers 默认资源回收并记录 PostgreSQL 容器事件。专用只读 Android 15 实例中的 Chrome 与 TalkBack 完成派活、查进度、审批、读固定证据及验收。合成目标实际写入一次，报告第 1 版回读为 `accepted`。1/1 通过，零失败、取消或跳过，用时 184.0 秒。临时转发已移除，模拟器已停止。验收记录包含无障碍焦点和控件文字，未采集实体设备扬声器音频。[五项操作与业务回执](../../../../../tests/community/daily-work/flows.mjs)

## 常规回归分片

从冻结 Git 归档运行 `node tests/community/run-suite.mjs --serial --shard=N/4`。已结束的分片如下。[社区回归入口](../../../../../tests/community/run-suite.mjs)

| 验收机与分片 | 用例 | 通过 | 失败 | 跳过 | 用时（秒） |
| ------------ | ---: | ---: | ---: | ---: | ---------: |
| macOS 1/4    |  123 |  122 |    0 |    1 |    2,212.6 |
| macOS 2/4    |  120 |  120 |    0 |    0 |    1,402.1 |
| Ubuntu 3/4   |  156 |  155 |    1 |    0 |    2,373.1 |
| Ubuntu 4/4   |  116 |  115 |    0 |    1 |    1,575.0 |

首轮共 515 项，512 项通过、1 项失败、2 项跳过、0 项取消。

macOS 1/4 未设置本地录音样本，跳过 SenseVoice 本地识别用例。随后从同一冻结构建提供合成 WAV 和已准备的本地 SenseVoice，单跑该用例 1/1 通过，零失败、取消或跳过，用时 3.3 秒。实际识别出句中的 `report` 和 `Friday`。[本地识别用例](../../../../../tests/community/web-voice.test.mjs)

macOS 2/4 和 Ubuntu 4/4 均退出 0。Ubuntu 4/4 的 Android Chrome 录音用例因未连接模拟器而跳过。同一候选已在[专用模拟器](#手机网页录音)补验通过。两分片均无取消用例。

独立 Ubuntu 的分片 3/4 中，持续计划交接用例完成接任、授权、启用及手动交办后，等待下一条来源变化自动派给现任员工时超时。用同一冻结构建单独重跑该用例，1/1 通过，零失败、取消或跳过，用时 64.7 秒。整轮保留原失败，尚未确定首次超时的原因。[持续计划交接用例](../../../../../tests/community/plan-handoffs.test.mjs)

持续计划交接用例改为先从计划活动读取该来源变化的处理结果。若被跳过或列为可补办，断言会报告具体原因。确认自动派活后，再核对任务列表中的任务编号和接任员工。原自动派活、权限、暂停和已有任务归属的断言继续运行。macOS 和独立 Ubuntu 使用同一测试文件及与本候选匹配的构建，均通过 4/4，零失败、取消或跳过，分别用时 63.4 秒和 44.7 秒。这次调整仅涉及测试，首次超时仍未复现。[计划活动读取](../../../../../packages/teloa/platform/src/domains/plans/index.ts) · [交接测试](../../../../../tests/community/plan-handoffs.test.mjs)

macOS 在同一冻结构建上将原交接用例单独重跑三次，均通过。独立 Ubuntu 沿用同一构建及 `10f40904` 的交接测试完整复跑 3/4，156/156 通过，零失败、取消或跳过，用时 1,326.4 秒，退出 0。复跑含首轮超时的交接用例，仍未复现首次超时。

其余三个首轮分片、3/4 完整复跑和两项有设备条件的专项补验合计覆盖 515 项，均已取得通过结果。以上保留各轮原始统计。

## 重构分支质量检查

在 `2bc20c9d` 的干净检出，以社区版重写起点 `0a13f393` 运行 `pnpm check:quality --base 0a13f393`，检查 3,278 个文件，退出 0。工作台与平台的导入边界由同一检查入口运行。[质量检查入口](../../../../../scripts/check-quality.mjs) · [导入规则](../../../../../eslint.config.mjs)

## 协议、SDK 与工作流重放

独立 Ubuntu 在冻结 Git 归档中串行运行 Node 协议版本、SDK 和 Worker 历史重放三个测试文件，17/17 通过，零失败、取消或跳过，用时 3.3 秒。复验覆盖协议降级时保留未确认回执、SDK 请求和回调签名，以及五种工作流历史。[协议](../../../../../tests/community/node-protocol-versions.test.mjs) · [SDK](../../../../../packages/teloa/sdk/tests/employee-api.test.mjs) · [历史重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

首次直接从正式安装包运行 Worker 的仓库测试时，5 项因发行包未附测试历史文件退出。随后从同一 Git 归档读取合成历史，用正式包自带的 Worker 和工作流构建直接重放，审批、计划触发、私人记忆整理、定时采集和员工执行 5/5 通过。Git 归档构建与正式包构建的工作流代码逐字节一致。两份构建文件的差异出现在末行内联源码映射。

独立 Ubuntu 再按 CI 的发行镜像入口挂载同一合成测试及夹具，以禁网、只读方式从正式 Worker 镜像重放。5/5 通过，零失败、取消或跳过，用时 1.8 秒，退出 0。[镜像重放命令](../../../../../.github/workflows/ci.yml)
