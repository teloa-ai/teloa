# 4f56b345 社区版发行验收

2026-12-02，从 DCO 签署提交 `4f56b345` 制作社区发行包。归档 SHA-256 为 `a2d46f5afe23bc3bb68de588f10374ea43d0fb140fea562c41c55a33aa41802f`。包内九个组件都位于 `packages/teloa/`。用独立工作树和解包后的源码分别离线按锁安装并构建。两处工作台与正式 Linux 平台镜像内的 723 个文件逐项核对 SHA-256，一致。平台、Node、Worker 和执行器镜像分别通过 28 份版权声明与许可的摘要校验。[源码包命令](../../../../../scripts/release/community-package.mjs) · [工作台逐页验收](../../2026-12-02-migrate-workbench-interface/verification.md#4f56b345-的逐页核对与五项日常工作--2026-12-02)

## 安装与断网开箱

从解包目录执行 `node <检出>/tests/community/run-suite.mjs --installers --release-dir <解包目录>`，本机 pnpm 和 Compose 两项全部通过，零失败、取消和跳过，用时 219.6 秒。原生启动重启后保留数据库、原 Node 身份与团队环境。Compose 安装核对宿主，完成配对、选用与解除配对。两种安装报告的组件、数据库版本及 Worker 程序一致。[安装验收入口](../../../../../tests/community/run-suite.mjs) · [实际运行组合比对](../../../../../tests/community/compare-release-modes.mjs)

断网启动，浏览器对外请求为零。随包示例载入三条合成记录，同一份正式团队包可新建团队，初始业务记录和外部连接绑定均为零。[断网开箱脚本](../../../../../tests/community/example/release.mjs)

## 运行边界与恢复

- 平台在禁网、只读容器中独立载入上游 Cordis 3.18.1，运行依赖中没有 DSH。以两版 DSH 复验同一平台和工作台的接入与接续。[引擎对照与官方模型实测](dsh-engine-upgrade.md#4f56b345-两版引擎与协议兼容--2026-12-02)
- Worker 镜像在禁网、只读环境重放五份历史，5/5 通过。运行隔离器使用 Linux arm64，测试确认非 root 身份、只读输入、可写临时目录、禁网和退出清理。[历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs) · [隔离检查](../../../../../deploy/community/check-tool-isolation.mjs)
- 后台实测从批准到外部目标回查有 35 个 Temporal 历史事件。已批准的单据按原请求写入与核对各一次。过期、拒绝、撤权以及收回授权时写入为零。默认 Compose 服务和测试目标合计内存采样约 525 MiB 空闲、608 MiB 峰值。[后台验收](../../../../../tests/community/background/acceptance.mjs)
- 冷恢复覆盖业务库、Temporal 两个库及 11 个卷。原生会话、失败输入的接续位置、团队环境和验收报告恢复成功。遗漏凭据时拒绝启动对应操作，部分恢复失败回滚。已写入与未收回执的工作分别核对，原目标均只保留一份写入。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

## 手机浏览器录音

在同版正式包、专用 Android Chrome 与本地语音识别的合成录音下，录音写入原草稿、录音期间的编辑保持、取消后音频清空。1/1 通过，零失败、取消和跳过，用时 81.2 秒。另验了手机网页 TalkBack 对五项日常工作的完整操作。[录音用例](../../../../../tests/community/web-voice-browser.test.mjs) · [桌面与手机复验](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-02--4f56b345-的桌面和手机复验)

独立执行 `node --test --test-name-pattern='prepared pinned SenseVoice' tests/community/web-voice.test.mjs`，令固定版 SenseVoice 在本地识别一段合成 WAV，1/1 通过，零跳过，用时 2.4 秒。这是标准社区回归中需要另行准备模型和录音的条件用例。[本地识别用例](../../../../../tests/community/web-voice.test.mjs)

## 容器与执行器

同版镜像串行运行 `packages/teloa/tool-executor/tests/*.test.mjs` 和 `tests/community/executor/*.test.mjs`，45/45 通过，零失败、取消和跳过，用时 822.5 秒。覆盖固定版 CLI、stdio MCP、受管脚本、两个 Node 连接方向、按原编号核对以及执行期间撤回授权。[执行器专项](../../../../../tests/community/executor/)

`pnpm test:team-environments` 通过。助手私有容器与两个团队各占独立环境。同团队员工可以访问团队文件，跨团队可读文件为零，撤回配对后无法重复接入。三环境同时工作时，合计采样约 808 MiB 空闲及 828 MiB 峰值。[团队容器用例](../../../../../tests/community/team-containers.mjs)

`pnpm test:private-source` 通过。平台无法直达合成的私网告警源，团队 Node 能读取并按一个来源更新原记录到第 2 版。断开浏览器后，Temporal 继续定时补采。暂停并重连没有补发，只有本人主动选择才出现下一次手动读取，未产生多余业务任务。[私网采集与回执](../../../../../tests/community/private-source-containers.mjs)
