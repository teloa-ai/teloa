# 4905d9f5 发行候选核验

2026-12-01，从签署提交 `4905d9f5` 生成 Git 归档和正式社区版源码包。与 `10ecd3c3` 的正式包逐文件比较，变化限于工作台源码和发行清单。此次源码包共 1,873 个文件。macOS 与独立 Ubuntu arm64 从同一个 Git 归档分别冻结依赖、离线安装并构建。701 个工作台文件的路径及 SHA-256 逐项相同。

| 归档               | SHA-256                                                            |
| ------------------ | ------------------------------------------------------------------ |
| Git 源码归档       | `c5f76c5f021c973073141dd05c899be99577d96a96edc0e6983c58f8bc82735c` |
| 正式社区版源码包   | `1cedd869e66ac0dbc12db3d3c0704889793f67c68c7d9194531bad70976b4546` |
| 工作台逐文件摘要表 | `de1d7be36b77ea41f893571a87178c345a1f14c37b31e21ef771964cdff198dc` |

macOS 另从正式源码包核对摘要、解压至空目录，运行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm -r --if-present run typecheck`，三个命令均退出 0。包内构建的 701 个工作台文件逐项匹配上述两份 Git 归档产物。七个包的独立类型检查全部通过。协议包由 TypeScript 编译，员工 SDK 的构建生成 OpenAPI 文件。验收期间核对仓库的 `packages/` 仅含 `teloa/`，工作台旧源仍从冻结基准读取。[发行打包入口](../../../../scripts/release/community-package.mjs) · [原界面来源核对](../../../../scripts/architecture/workbench-source-inventory.mjs)

## 同一构建的专项证据

- 独立 Ubuntu 复验桌面纯键盘、十种语言的首页、跨设备设置及终端字体，8/8 通过。另在 macOS 使用专用模拟器的手机读屏办完五项日常工作，并实测两种浏览器的首次有效输入时间。[桌面与手机](../../migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--4905d9f5-的桌面键盘和十种语言) · [首屏样本](../../migrate-workbench-interface/evidence/first-screen.md#2026-12-01--4905d9f5-首页复验) · [手机网页录音](voice-and-terminal-return.md#4905d9f5-的手机网页录音)
- 用生产依赖目录独立启动 Cordis 平台。原 Node 关闭后，已登录的工作台和公开接口读回两条已确认消息，未登录读取返回 401。[平台独立启动](dsh-engine-upgrade.md#4905d9f5-的平台独立启动)
- 固定版与候选版 DSH 经两种连接方向接续原生会话，读取相同的工作台入口。连同协议和 SDK，macOS 共 16/16 通过。独立 Ubuntu 的无 DSH 离线协议通过 5/5。[双版本接续与离线协议](dsh-engine-upgrade.md#4905d9f5-的双版本接续和离线协议)
- 从 macOS 冻结 Git 源码运行 `node --test --test-concurrency=1 --test-reporter=tap packages/teloa/worker/tests/history-replay.test.mjs`，5/5 通过，零失败、取消或跳过，用时 0.6 秒，退出码 0。回放覆盖审批及 Worker 重启、定时计划、私人记忆整理、定时采集与员工额度变动。发行镜像中的回放另按安装组合记录。[回放断言](../../../../packages/teloa/worker/tests/history-replay.test.mjs)

## 常规回归分片

从原 Git 归档构建后执行 `node tests/community/run-suite.mjs --serial --shard=N/4`。macOS 依次运行 1、2，独立 Ubuntu 依次运行 3、4。同一台机器串行启动一组回归分片。

- Ubuntu 分片 3/4 通过 156/156，零失败、取消或跳过，用时 1,749.9 秒，退出码 0。
- macOS 分片 1/4 共 123 项，122 项通过、1 项失败，零取消及跳过，用时 1,674.3 秒，退出码 1。原用例在单记录委托的 12 秒窗口内检查重叠来源授权，收到 HTTP 200，预期 409。调整测试时序后，在同一运行产物上用修订后的测试在两端各通过 1/1。原分片保留，修订随 `f1b5860c` 签署提交。[原失败与两端专项结果](delegated-tool-approvals.md#先核对生效范围再让委托到期)
