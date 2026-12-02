# 72aefc3a 社区版发行验收

2026-12-02，从 DCO 签署提交 `72aefc3a55ffc1f41985e13c26cc8e6d78cc07d9` 在独立检出构建社区版，运行 `pnpm community:pack --output <发行包>`。源码包 SHA-256 为 `13240b7f26588a0d86f458c9b4e1eaf1bf4393a7ca222e88a8ffe9cc46056cb7`。包内九个组件均在 `packages/teloa/`。平台、Node、Worker 和执行器四个 Linux arm64 镜像由该包构建，均通过 28 份许可和版权声明的 SHA-256 核对。[源码包入口](../../../../../scripts/release/community-package.mjs)

独立检出、解包后离线构建与平台镜像中的 723 个工作台文件逐项 SHA-256 一致，也与 [4f56b345 的工作台构建](release-4f56b345.md)一致。`git diff 4f56b345 72aefc3a -- packages/teloa` 只有 Node 的版本能力声明变化。工作台、平台、适配器、Worker 与执行器源码无差异。逐页、键盘、读屏和手机录音结果按相同产物引用，相关失效链路另在新签署版本复验。[工作台逐页验收](../../2026-12-02-migrate-workbench-interface/verification.md#4f56b345-的逐页核对与五项日常工作--2026-12-02) · [4f56b345 的手机网页录音](release-4f56b345.md#手机浏览器录音)

## 协议和工作台回归

- `node --test --test-concurrency=1` 运行 `node-protocol-versions`、`project-milestone-node`、`project-retrospective`、`desktop-open-workbench`、`personal-environment-tools`、`dialogue-folders`、`employee-computer-browser` 和 `team-purge` 八个社区测试文件。独立检出共 23/23 通过，零失败、跳过和取消，用时 318.6 秒。覆盖数据库提交后丢回执、两个连接方向的项目复盘、旧版协商、个人环境与原 Node 文件对比、跨设备目录和员工独立窗口。系统应用调用校验使用替身程序记录交给系统的操作和路径。[回归过程](community-suite.md#协议-22-继续协商项目复盘能力--2026-12-02) · [本机打开验收边界](../../2026-12-02-migrate-workbench-interface/evidence/desktop-open-actions.md)
- `node --test tests/community/engine-upgrade/compare.mjs` 对照固定版 DSH `0.2.1-rc.2` 和候选版 `0.2.1-rc.3`。固定同一平台和工作台，两种连接方向均接回原生会话。候选版继续处理发行引擎留下的失败输入。TAP 共 3 项通过，零失败、跳过和取消，用时 81.8 秒。[引擎对照](dsh-engine-upgrade.md)
- 官方 DeepSeek 端点以合成内容实际往返两轮并接续同一原生会话，验收时用的是 `e7f8de1a` 的 Node 镜像。该端点与 Node 适配器源码在后续提交保持一致。最终候选的版本协商和同会话接续使用本地合成端点独立复验。[官方端点调用记录](dsh-engine-upgrade.md#4f56b345-两版引擎与协议兼容--2026-12-02)

## 安装与后台

- `node tests/community/run-suite.mjs --installers --release-dir <解包目录>` 使用发行产物实测本机 pnpm 及 Compose，两项通过，零失败、跳过和取消，用时 153.7 秒。比较安装回执，组件、数据库结构版本和 Worker 程序一致。[安装入口](../../../../../tests/community/run-suite.mjs) · [比较安装回执](../../../../../tests/community/compare-release-modes.mjs)
- `node tests/community/example/release.mjs` 在内部容器网络实测断网开箱。浏览器对外请求为零，同一份正式安全运营包打开有三条合成记录的示例，也能新建初始记录和连接数均为零的团队。[断网示例](../../../../../tests/community/example/release.mjs)
- 禁网只读运行的正式平台镜像独立加载上游 `cordis@3.18.1`，核对已安装的运行依赖没有 `@deepseek-ai/*` 或 `dsh-context`。同条件的正式 Worker 镜像重放五份历史，5/5 通过，零失败、跳过和取消。[平台入口](../../../../../packages/teloa/platform/src/index.ts) · [Temporal 历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)
- `node tests/community/background/acceptance.mjs` 用正式 Compose 镜像验证真实 Temporal 与本人批准。批准和断线核对产生 35 条流程历史事件，外部目标收到一次写入和一次核对。自批及摘要不匹配均遭拒绝。拒绝、撤权、过期和收回授权后都没有写入。默认服务与合成目标合计采样约 520 MiB 空闲、590 MiB 峰值。[后台验收](../../../../../tests/community/background/acceptance.mjs)

## 恢复与隔离

- `node tests/community/recovery/acceptance.mjs` 在独立安装完成业务库、Temporal 持久化与可见性库以及 11 个卷的冷备恢复。读回原生会话、失败输入接续位置、团队环境和第 1 版验收报告。缺少凭据的目标拒绝操作，部分恢复失败则回滚。在途批准恢复后可拒绝，外部目标写入为零。已办结与断线待核对的两份工作都从原目标取回，分别各有一次写入、一次查询和一条结果。[冷恢复入口](../../../../../tests/community/recovery/acceptance.mjs)
- `pnpm community:check-tool-isolation` 通过实际 Linux arm64 容器，执行身份 UID 1000、输入只读、临时目录可写、网络关闭、退出后可回收。固定版 CLI、stdio MCP 和脚本的完整 45 项执行器回归已在 `4f56b345` 的发行构建通过，本轮 Node 改动只涉及协商版本较高时恢复项目复盘等能力的声明。[实际隔离入口](../../../../../deploy/community/check-tool-isolation.mjs) · [45 项执行器与团队隔离](release-4f56b345.md#容器与执行器)
- `pnpm test:team-environments` 以该候选的正式镜像实测助手和两个团队各自隔离。团队容器内手动终端为 root，同团队可见共享文件，另一团队可读的文件为零，撤回配对后被拒。`pnpm test:private-source` 在独立容器网络验证平台无法直接到达告警源，团队 Node 采集和回查成功。关闭浏览器后实际 Temporal 继续读；暂停后的重连不补发，显式手动读取才新增一次源端请求，没有新建业务任务。[环境与终端](../../../../../tests/community/team-containers.mjs) · [来源接入](../../../../../tests/community/private-source-containers.mjs)
