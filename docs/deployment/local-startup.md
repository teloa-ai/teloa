# 在本机启动社区版

| 希望助手在哪里工作                 | 从仓库根目录启动                                                |
| ---------------------------------- | --------------------------------------------------------------- |
| 当前电脑，可选择本机项目目录       | `pnpm community:start --workspace /path/to/project`             |
| 助手自己的容器，默认目录为 `/work` | `docker compose -f deploy/community/compose.yaml up -d --build` |

两种入口分别创建自己的安装和数据。业务团队都在各自的工作容器里运行。[启动方式与环境归属](../architecture/foundation/a2-deployment-topology.md#两种平台启动方式a2-d08)

两种方式都需要当前终端能连接 Docker 服务。[启动前检查](community-install.md)

启动后可导出这套安装的[组件和数据库版本](release-versions.md)。

## 用 pnpm 启动

从仓库源码预先构建社区版时，运行 `pnpm build`。该命令只构建 `packages/teloa/` 下的组件。检查这些包的 TypeScript 源码和 SDK 声明可运行 `pnpm typecheck`。

准备项目所需的 Node.js、pnpm 和本机 Docker，从仓库根目录执行 `pnpm install --frozen-lockfile`。启动命令会构建平台、工作台、Worker 和固定版 DSH 的 Node 适配器。若已构建这一版本，可以加 `--no-build`。Docker 提供 PostgreSQL、Temporal 和团队容器。

启动终端会显示电脑名、系统账号、项目目录和工作台地址。首次登录时，在另一个终端运行 `pnpm community:setup-code`，把一次性初始化码填入工作台并设置密码。以后用同一个密码登录。[宿主机权限说明](../architecture/foundation/a2-teloa-node/host-trust.md)

默认工作台地址是 `http://127.0.0.1:3000`。用 `--port` 更改端口，或用 `--host` 显式选择监听地址。团队容器经单独的 Node 端口连接宿主平台。数据库和 Temporal 的宿主端口只绑定回环地址。

安装状态默认在 `~/.teloa/community`。若启动时指定了 `--state /path/to/installation`，获取初始化码时也传同一目录。在工作台添加正式团队后，使用团队详情中的编号准备容器。

```sh
pnpm community:team-environment --native ~/.teloa/community --team <team-id>
```

首次准备团队时会选择该安装的 Node 镜像，此后各团队使用同一镜像版本、各自的工作卷。按 Ctrl+C 停止本次本机运行。使用同一状态目录重新启动后，私人助手在原配对就绪时即可连接并继续原对话。之前运行的团队容器独立于私人助手逐个恢复，沿用各自的配对和工作卷。[打开个人与团队终端](../teams/environment-terminals.md)

## 用 Compose 启动

迁移已在使用的社区版 Compose 安装时，可在维护窗口备份并恢复到独立安装。[备份与恢复](backup-and-recovery.md)

首次获取初始化码用 `docker compose -f deploy/community/compose.yaml exec -T platform node lib/server.js setup-code`。准备团队时执行 `pnpm community:team-environment --team <team-id>`；如果使用了自定义 Compose 项目名，追加 `--project <name>`。助手默认在独立容器里工作。要在助手对话使用宿主电脑，需要[另行配对那台电脑](pair-a-computer.md)。[为对话选择环境](../teams/conversation-environments.md)

配对后，[对话的环境与目录](../teams/conversation-environments.md)和[终端账号](../teams/environment-terminals.md)按所选目标生效。同机访问范围见[宿主权限](../architecture/foundation/a2-teloa-node/host-trust.md)，连接方向和组件报告见[Node 协议](../architecture/foundation/a2-teloa-node/node-protocol.md)与[运行诊断](../architecture/core/b7-observability-and-audit.md)。

团队需要使用隔离容器运行技能脚本时，由部署者[为团队环境登记可信执行器](team-skill-executor.md)。

## 准备网页语音模型

首次使用本地语音识别时，在该安装的助手 Node 上准备固定版 SenseVoice 模型。准备命令会下载并核验模型文件。已有文件通过校验后可离线转写。模型存放在助手 Node 的持久数据目录。

| 启动方式  | 从仓库根目录执行                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| 本机 pnpm | `pnpm community:prepare-voice`，自定义安装加 `--state /path/to/installation`                                      |
| Compose   | `docker compose -f deploy/community/compose.yaml exec -T assistant node /opt/teloa/node/lib/cli.js prepare-voice` |

在对话输入框点「语音输入」，或在悬浮助手点「语音留言」，完成录音后可在原对话输入框修改文字。浏览器通过 HTTPS 或本机 localhost、回环地址访问时可以请求麦克风权限。跨设备使用普通 HTTP 的用户可继续打字。[网页语音规则](../architecture/entrypoints/d3-voice-and-devices.md)

## 选用 MiniMax 网页语音识别

打开「设置 → 语音服务」，在「识别来源」中选择「MiniMax 云端」，填写 MiniMax 识别 API Key，点「保存识别凭据」。此时当前来源仍为本地。确认希望将新录音发给 MiniMax 后，再点「保存识别设置」。看到「当前使用 MiniMax 云端」后，从对话框开始录音，完成后可在原输入框核对文字。

切回「SenseVoice 本机」并保存即可恢复本地识别。更换或移除密钥也会恢复本地选择。两个标签页选用的来源发生变化时，需要重新录音，已有文字草稿会保留。[D3 识别位置](../architecture/entrypoints/d3-voice-and-devices.md#录音在哪里识别d3-d01)
