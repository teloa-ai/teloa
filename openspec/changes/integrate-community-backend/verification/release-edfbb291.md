# edfbb291 发行候选核验

2026-12-01，从 DCO 签署提交 `edfbb291` 生成 Git 源码归档和正式社区版源码包。与 `c14e9f94` 的发行包逐文件比较，文件清单相同。有变化的内容是受管脚本调用时限涉及的四个源码文件，以及记录本次提交的发行清单。[时限修订](managed-tool-isolation.md#本地应用准备的执行时限) · [上一候选](release-c14e9f94.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `f523096d467d3949ff922c1edcc4d1455c2173f09c02051f8f822b18b3ba74e3` |
| 社区版正式源码包 | `243a6133f6acae1a302e3e746f8a80860bfb28a2100e2796adfe4146a40885cf` |

正式包有 1,874 个文件、203 个目录和 9 个组件。独立 Ubuntu 分别核对两份归档摘要并解压，在两个目录中执行 `pnpm install --frozen-lockfile --offline` 和 `pnpm build`，均成功。两次构建的 701 个工作台文件路径和 SHA-256 一致，也与上一候选逐项吻合。

## 工作台来源与验收清单

重新运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json`。53 行页面均定位到构建目标和前后图，66 处原注册通过检查。1,254 个原宿主文件中，1,160 个可从具体页查到运行时引用，89 个由页面的本地类型引用定位，余下 5 个与跨页接线表逐项匹配。此项检查的范围是源码、构建目标和截图证据。[跨页接线](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md#原宿主的跨页接线) · [操作验收](../../migrate-workbench-interface/tasks.md)

## 正式包镜像与历史重放

独立 Ubuntu 从正式源码包构建以下 Linux arm64 镜像。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `8666af8f6a7f50273e1cea38548089a24000269fe5ec04854676f20345c07ff1` |
| Node       | `afd048992bb12323d04be70bbb87d1d43f7a2a598d40433bb34d68d631389eb4` |
| Worker     | `426686254fb120b70ce0a2095c2f68c216a65876f9c8ca57d00d834ec740c986` |
| 工具执行器 | `e087eb8e8e80f4545a266572e3381e04c92a573358896bedeecfd0612a98b4df` |

平台镜像内的 701 个工作台文件逐项匹配正式包的离线构建。四个镜像均在禁网、只读条件下通过 28 份许可及声明的摘要核对。按 CI 的挂载和容器约束，从 Worker 镜像重放 5 份 Temporal 历史，5/5 通过，零失败、取消或跳过，用时 1.7 秒。[发行验收命令](../../../../.github/workflows/ci.yml) · [历史重放测试](../../../../packages/teloa/worker/tests/history-replay.test.mjs)

## 正式包空环境安装

在独立 Ubuntu 从正式包的解包目录运行冻结源码中的 `node tests/community/run-suite.mjs --installers --release-dir <正式包解包目录>`，使用上节核对过的发行镜像。两种安装均通过，2/2，零失败、取消或跳过，用时 266.3 秒，退出码 0。

- pnpm 安装从空目录启动宿主助手和两个独立团队环境，重启后保留原数据库、配对身份及各团队文件。
- Compose 安装从工作台查阅实际宿主资料，配对、选用明确的工作目录，然后解除配对。

[pnpm 安装用例](../../../../tests/community/native-installation.test.mjs) · [Compose 安装用例](../../../../tests/community/personal-node-compose.test.mjs)

## 独立 Ubuntu 的本地应用复验

暂停早期 Node 测试进程继续启动新用例，保留它们正在办理的工作。用独立构建和原测试运行：

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  tests/community/executor/skill-local-applications.test.mjs
```

2 项中 1 项通过、1 项失败，零取消或跳过，用时 68.6 秒，退出码 1。Node 主动连接通过，核对了 CLI、同一 stdio MCP 进程的两次读取、原回执和运行中的撤权。平台主动连接用例在 22.4 秒时返回 `Team skill execution unavailable`。此前定位的 25 秒子调用上限解释不了这次总用时以内的失败。早期进程已恢复调度；本次失败按单独临时目录分段诊断。

从同一构建复制到独立目录，增加 Node、执行器和测试阶段记录，保持用例动作、断言和时限。平台主动连接的诊断用例 1/1 通过，零取消或跳过，用时 62.3 秒，退出码 0。三个子调用均取得回执。撤销父脚本授权后，下一次子调用在核验时被拒绝，与原断言一致。本次未复现此前 22.4 秒时的中止。另以原文件、原构建和独立执行窗口串行复验两种连接方向。

原文件再次运行的结果仍为 1 项通过、1 项失败，零取消或跳过，退出码 1。平台主动连接在 52.3 秒时返回同样错误。Node 主动连接通过。此轮总用时 113.6 秒。后续诊断只在错误发生时记录原因，减少持续输出对调用时序的影响。

仅记录错误的诊断用例在 48.7 秒时重现中止。调用尚未到达脚本的第一个 CLI 或 MCP，Node 已开始读取签署许可对应的脚本制品，随后分块下载错误被包装为 `File content unavailable`。该次结果为 0/1，通过在该传输链路两侧记录原始错误继续区分具体原因。

带传输错误日志的单方向用例随后 1/1 通过，零取消或跳过，用时 88.8 秒，退出码 0。日志只有预期撤权触发的错误，没有捕获到新的分块下载中止。

保留传输错误日志，按原测试文件串行运行两轮。每轮两个连接方向均通过，分别用时 144.8 秒和 96.8 秒。两轮没有输出分块下载错误。原构建未加诊断时的失败保留在上文。

## 独立 Ubuntu 的原对话计划复验

在同一个 Git 归档构建上串行运行 `tests/community/conversation-plans.test.mjs`。该次同时有早期回归在运行。1 项达到 150 秒的测试时限，零通过、1 项取消，用时 159.4 秒，退出码 1。该次未输出失败的具体浏览器操作。相同测试夹具修订的 macOS 通过记录见[对话计划卡验收](../../migrate-workbench-interface/evidence/conversation-plan-cards.md#连续控制错误响应与后台刷新)。

在早期用例结束并暂停启动新用例后，用相同构建、测试文件和时限串行复验，Ubuntu 1/1 通过，零失败、取消或跳过，用时 40.0 秒，退出码 0。
