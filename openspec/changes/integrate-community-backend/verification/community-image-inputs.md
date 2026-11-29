# 社区镜像的构建输入

## Node 镜像的发行范围

2026-11-29，解开 `456e9e7c` 的社区源码包，可以看到独立的团队插件宿主程序，Node 的 Dockerfile 还提供了对应构建目标。团队通过业务包采用 DSH 插件已暂缓。此次从正式构建中移除了该目标、适配器专用出口、执行器专用宿主控制和单独的恢复命令。原宿主验收的源码位置已固定到 Git 提交。[A5 交付范围](../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围) · [原宿主验收](isolated-dsh-extensions.md)

对暂存树两次打包得到相同摘要。解包确认普通团队环境准备命令、执行器和 Node 构建文件均在，插件专用入口已移除。macOS 真实 DSH 对话的环境操作与团队技能执行器登记两项通过。[打包用例](../../../../scripts/tests/community-source-package.test.mjs) · [个人环境工具](../../../../tests/community/personal-environment-tools.test.mjs) · [技能执行器登记](../../../../tests/community/skill-host-registration.test.mjs)

## 各镜像实际安装哪些依赖

第一次构建 Node 时，pnpm 核验了整份社区源码包的 1,300 条依赖快照，其中包括工作台的表格组件。npm 元数据请求失败后，冻结安装中止。同一归档的回归用例也在 Node 安装输入中找到了工作台专用依赖。

镜像现在按 Dockerfile 实际复制的工作区清单选择依赖。对照发行锁逐项比较所选快照、解析记录、可选包和完整性摘要，再在四个单独目录执行 `pnpm install --offline --frozen-lockfile --ignore-scripts`。该项检查验证离线安装输入。[筛选与打包](../../../../deploy/community/isolate-build.cjs) · [四种镜像的归档回归](../../../../scripts/tests/community-source-package.test.mjs)

| 镜像       | 从 1,300 条中选取的快照 | 核对的组件      |
| ---------- | ----------------------: | --------------- |
| Teloa Node |                     682 | 固定版 DSH      |
| Worker     |                     426 | Temporal Worker |
| 平台       |                     677 | 工作台表格组件  |
| 工具执行器 |                      97 | MCP SDK         |

独立 Ubuntu arm64 验收机核对源码包摘要，从空目录离线安装并执行 `pnpm build`。产物中的 Node 适配器可解析固定版 DSH，原插件宿主子路径已从包出口移除。

从同一源码包实际构建 Linux arm64 的 Node 镜像。构建时验证了 DSH 的配套依赖；关闭容器网络并以镜像默认账号运行，DSH CLI 返回 `0.2.1-rc.2`，镜像入口为 `node /opt/teloa/node/lib/cli.js`。Worker、平台和工具执行器在本轮验证到离线冻结安装。

macOS 在解压目录运行 `pnpm community:start`，指定本次构建的 Node 镜像准备两个正式团队。私人助手通过真实 DSH 与合成模型对话，手动终端读到本机项目的标记文件；两个团队各获独立环境，重启后原数据库和配对身份可继续使用。安装用例 1/1 通过，耗时 252 秒。[本机安装与重启用例](../../../../tests/community/native-installation.test.mjs)

## 从签署的发行包运行工具执行器

从 `d411796a` 的发行包构建工具执行器镜像，实际安装核验 97 条快照。准备团队、登记执行器身份后，真实团队 Node 通过只读挂载的专用卷取得执行器的签署回执。重建团队容器后，原工作文件、环境编号和配对身份仍可用。先运行只查回执的模式，再运行允许受管脚本的模式，两次均读到对应状态；停止执行器后查询返回不可用。验收 1/1 通过，耗时 304 秒。测试组合使用本次的 Node 和工具执行器，平台镜像来自 `1fc77116`，Worker 来自 `ae5df10b`。[团队容器与执行器联验](../../../../tests/community/executor/deployment.test.mjs)

## 在发行版 Worker 内重放历史

从 `d411796a` 的同一发行包构建 Linux arm64 Worker。关闭网络，以镜像默认用户和只读根文件系统加载随包构建的工作流，仅挂载测试程序和固定历史。批准后恢复、计划触发、私人记忆整理、业务来源采集、员工额度变化五种历史全部重放成功，耗时 4.7 秒。发行 CI 在镜像构建后执行同一检查。[重放用例](../../../../packages/teloa/worker/tests/history-replay.test.mjs) · [发行验收入口](../../../../.github/workflows/ci.yml)
