# 7e81277a 发行候选核验

2026-12-01，从签署提交 `7e81277a80cc43f8e11461344d809efbb7eb4bc4` 取得 Git 归档与正式源码包。下列结果分别对应该候选的产物、安装和测试。上一候选 `2062c129` 的整轮仍保留原始结果。[发行验收要求](../tasks.md#9-r09-正式社区版交付) · [上一轮源码与验证](community-suite-release-candidates.md#2062c129-的整轮测试源码) · [后续候选](release-a23fa69f.md)

## 源码与制品

| 文件             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码归档     | `327a0032adfa50c376dbb227f83bd2aa5848619baecbb93171977fa06df86192` |
| 正式社区版源码包 | `7b9f6c93fa1841e9fab7b4be9895eeb25038fa5be357d295df6e9f497ac28c63` |

- 解包逐项核对 3,686 个 Git 条目的内容及权限，发行清单的源码提交号一致。macOS 从两份归档分别用 `pnpm install --offline --frozen-lockfile` 安装后构建。两次构建的 701 个工作台文件一致，也与 `cf92ae44` 的正式包工作台逐字节相同。Node、执行器与协议本次修复的三份 JavaScript 在两次构建中摘要一致。[执行器修复和专项复验](environment-release-audit.md#执行器套件与预检修复)
- 从正式源码包构建平台、Node、Worker 和受管执行器四个镜像。逐镜像核对 28 份许可和声明。平台镜像中的 701 个工作台文件与源码包构建相符。Node 和执行器运行时的修订实现及各自载入的协议文件摘要均匹配；禁网检查读到平台 Cordis `3.18.1`、DSH 运行依赖数为零，Node 为 DSH `0.2.1-rc.2` 与配套 Cordis `4.0.5`。Worker 镜像的历史重放 5/5 通过。
- 将两份源码归档及同版工作台传到独立 Ubuntu，远端逐份核对 SHA-256。重新解包检查 3,686 个 Git 条目和 701 个工作台文件，并比对原冻结锁、各包清单和依赖链接。该环境将在上一轮退出后从新检出单独编译后端并开始整轮。正式安装的回执单独登记。

## 正式安装与仓库检查

在 macOS 从正式源码包运行 `node <冻结源码>/tests/community/run-suite.mjs --installers --release-dir <源码包解包目录>`。本机 pnpm 与 Docker Compose 各走一次空安装，2/2 通过，零失败、跳过或取消，用时 226 秒。本机路径核对团队环境和工作文件在重启后保留。Compose 路径核对宿主机身份、个人配对、浏览器选择及撤销。

在独立 Ubuntu 26.04.1 arm64 用两份相同归档重新冻结安装和构建。从正式包独立生成四个 Linux 镜像，逐镜像核对 28 份许可和声明，包内构建的 701 个工作台文件也与 macOS 摘要一致。在该机第一轮安装测试中，Compose 配对通过，原生安装驱动缺少已编译的协议测试依赖，未进入安装。补齐同一签署源码的测试构建后以原断言复验，两种空安装均通过，2/2，零失败、取消或跳过，用时 477.0 秒。[原生安装](../../../../../tests/community/native-installation.test.mjs) · [服务器 Compose 安装及配对](../../../../../tests/community/personal-node-compose.test.mjs)

官方目录缓存与团队为空时，再用内部网络运行离线开箱验证。示例团队显示 3 条合成记录，正式团队有 0 条示例记录、0 个实际绑定。浏览器外部请求数为零。比较两套运行中的安装，组件版本、数据库结构和实际 Worker 程序一致。[安装副本比较](../../../../../tests/community/compare-release-modes.mjs) · [离线开箱](../../../../../tests/community/example/release.mjs)

独立 Ubuntu 使用同一发行包完成离线开箱和安装副本比较，两条命令均以 0 退出。读取相同的示例记录数、正式团队空记录和空绑定。该机两套安装的组件、数据库版本和实际 Worker 文件也逐项一致。[离线开箱与对照命令](../../../../../.github/workflows/ci.yml)

在同一候选回归了员工脚本授权、项目资料、项目复盘和团队交接四份此前修订的浏览器用例，5/5 通过，零失败、跳过或取消，用时约 152 秒。常规整轮分别在上一进程结束后启动。隔离执行器套件、在途审批与同版冷恢复单独记录。[浏览器原用例](../../../../../tests/community/project-materials.test.mjs) · [隔离执行器验收](environment-release-audit.md#执行器套件与预检修复)

工作台专项另有 11/11 通过。已重新核对同版的 53 行迁移目标和截图，实际验收范围与仍缺的操作见[工作台验收](../../2026-12-02-migrate-workbench-interface/evidence/release-7e81277a-workbench.md)。

该签署提交的 `pnpm check:quality --base 0a13f393` 检查 3,262 个文件并通过，`pnpm test:repo` 通过 25/25，`openspec validate --all --strict` 通过 7/7。构建仍有资源块体积提示，工作台内容和首屏验收基线可按摘要对照。[首屏记录](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-01--cf92ae44-的正式包首屏)

## 隔离执行器

macOS 从 `7e81277a` 独立检出运行 CI 的执行器套件，包含真实隔离容器。45 项通过，零失败、取消或跳过，退出码 0，用时 952.6 秒。核对了应用回调缺失时停止、员工授权与账号隔离、两种 Node 连接方向、调用和读回原回执，以及撤权后停止回传且不重投。早期候选的失败仍保留在[预检修复记录](environment-release-audit.md#执行器套件与预检修复)。

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs
```

## 引擎兼容和后台审批

同版平台和工作台连接两个实际 DSH 版本，两种连接方向均通过。引擎、会话与协议用例合计 13/13，运行前后发行锁定文件摘要一致。[引擎复验](dsh-engine-upgrade.md#7e81277a-的引擎与协议复验)

正式镜像运行 `node tests/community/background/acceptance.mjs --evidence <测试目录>`，退出码 0。使用真实 Temporal 和本地合成业务目标，本轮未启用模型调用。审批后让 Node 断线并重连，目标确认一次写入、一次查询、保留一条业务记录。Temporal 最终完成，实际流程历史有 35 条事件。自批和篡改摘要均被拒，拒绝、撤回、过期或授权收回产生零次写入。长参数批准和结果未确认路径各从原目标查回唯一结果。[后台验收用例](../../../../../tests/community/background/acceptance.mjs)

同一验收在 macOS 的 Linux arm64 Docker 环境采样，空闲约 543 MiB，高峰约 609 MiB。统计平台、Node、数据库、Temporal 和 Worker，团队环境数为零。验证目标、浏览器及宿主测试进程排除在统计外。[测量规则](../../../../../docs/architecture/foundation/a7-skeleton-milestone.md) · [采样实现](../../../../../tests/community/background/memory.mjs)

## 冷恢复复验

从同一源码包与镜像运行冷恢复驱动，首次退出码 1。恢复端已读回同一助手 Node、团队文件、平台内容摘要、已验收报告、凭据条目和原生会话号。同一失败输入检查点在原安装可续接，恢复后的第一次查询返回 `available: false`，在续接断言处停止。

含计时的诊断副本保持全部原断言和镜像，重新从空卷恢复，退出码 0。原安装检查点在 4.08 秒返回，恢复后首次读取在 8.80 秒返回同一摘要。复跑找回 11 个卷、三套 PostgreSQL 数据库及固定报告。拒绝的待批动作保持零写入，待核对及已完成的动作各一次写入、一次查询。除停写时间外，回执与 `cf92ae44` 的 14 个字段一致。首次失败保留，根因未确认。[实际断言](../../../../../tests/community/recovery/acceptance.mjs) · [本轮回执](../evidence/cold-recovery-7e81277a.json) · [前一发行候选的恢复](cold-recovery.md#cf92ae44-的同版冷恢复)

独立 Ubuntu 26.04.1 arm64 从本机已验证的正式包构建镜像，使用签署源码中的原冷恢复驱动，从同版源安装恢复到独立空安装。退出码 0，两端回执除停写时间外的 14 个字段逐一一致，包括原生会话、失败检查点、回滚及外部回执计数。[Ubuntu 回执](../evidence/cold-recovery-7e81277a-ubuntu.json)

## 员工交接的整轮超时复验

上一候选 Ubuntu 的第 394 项在丢失响应后，等「重新提交原请求」超过 30 秒。用原测试及断言分别复跑，macOS 的 `7e81277a` 构建通过 1/1（约 44 秒），独立 Ubuntu 的原冻结构建通过 1/1（约 26 秒）。两端均核对查无回执前零次变更、按原请求重送、恢复同一条交接历史。复跑未重现超时，原失败保留，根因未确认。[原工作台操作](../../2026-12-02-migrate-workbench-interface/evidence/employee-task-handoffs.md) · [浏览器回归](../../../../../tests/community/task-succession.test.mjs)

## 恢复团队的整轮超时复验

本候选的独立 Ubuntu 常规整轮第 428 项，在确认恢复后等待「归档团队」按钮超过 12 秒，在核对本次写入记录之前结束。保留原失败。冻结源码和同一构建单独串行复验 `tests/community/team-resume-preview.test.mjs`，1/1 通过，零失败、取消或跳过，用时 35.4 秒。核对只有所选团队产生一次恢复请求，另一团队仍归档，工作空间仍暂停后台工作，原来源游标和任务数未变化。单跑尚未确定整轮超时的原因。[恢复操作与回执](../../../../../tests/community/team-resume-preview.test.mjs)

## 独立 Ubuntu 常规整轮结果

2026-12-01，冻结源码运行 `node tests/community/run-suite.mjs --serial`，原报告 514 项中 510 项通过、1 项失败、1 项因超时取消、2 项跳过，退出码 1，用时 9,115.9 秒。第 154 项员工对话的 DSH 清单超过 180 秒总时限，第 428 项是上节的恢复团队按钮等待。跳过项为 Android Chrome 网页录音和使用独立合成 WAV 的 SenseVoice 识别。原始结果保留，之后候选的专项与整轮分别记录。[清单用例](../../../../../tests/community/execution-team-browser.test.mjs) · [后续候选](release-a23fa69f.md)
