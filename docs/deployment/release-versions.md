# 查看一次安装的版本组合

维护者在要交付的提交运行 `pnpm release:pack`（也可用 `pnpm community:pack`），也可以用 `--output /path/to/teloa.tar.gz` 指定新文件。命令输出源码包的 SHA-256 和完整提交号。解压根目录的 `INSTALL.md` 给出两种启动方式，`release-manifest.json` 记录构建输入。运行中的镜像、数据库结构和工作台摘要通过下面的命令读取。[源码包安装说明](community-install.md)

发行版本取自所选提交中的社区版平台包。

维护者可以在安装运行时导出一份 JSON 清单。它列出实际安装的组件和数据结构，适合在升级前保存，或在恢复后与原清单核对。[A7 版本组合](../architecture/foundation/a7-version-combinations.md)

在启动这套社区版的仓库中任选一条命令。使用 pnpm 时传入此次启动的状态目录，使用 Compose 时传入项目名。默认值如下。

```sh
pnpm --silent community:versions --native "$HOME/.teloa/community"
pnpm --silent community:versions --project teloa-community
```

要保存结果，在所选命令后加上 `> release.json`。命令使用维护者当前的 Docker 连接。远端 Compose 安装可在目标主机执行。原生安装需使用当次启动的 Node.js 和编译产物。

在组件的 `libraries` 中可以查看它实际加载的 Teloa 运行依赖。每项列出包名、版本和发行代码 SHA-256，并继续列出该包的依赖。例如 Worker 使用的那份平台代码可与平台服务的清单逐项核对。即使版本号相同，更换任一所列包的运行代码也会改变使用它的组件回执。

核对默认发行组合时，平台代码更新后，从同一份源码包重建平台和 Worker，再检查 Worker 依赖中的平台摘要与实际平台是否一致。

| 清单字段                                        | 从哪里核对                                                                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `components.platform`                           | 平台安装包、上游 Cordis 和控制协议。工作台版本取自前端构建，分别给出首页和全部发行静态文件的 SHA-256。                                 |
| `components.node`                               | 默认私人助手安装的 Teloa Node、DSH 适配器、引擎、引擎配套 Cordis 和协议。另行配对的电脑和团队节点可在工作台查看其在线报告。            |
| `components.worker`、`temporalServer`           | Worker 安装的 Temporal 客户端、Worker 和 Workflow SDK 版本，以及 Temporal 服务容器中二进制文件报告的版本。                             |
| `databases`                                     | PostgreSQL 服务版本、业务库连续应用到的迁移编号、Temporal 持久化库和可见性库各自的当前及最低兼容版本，以及助手 SQLite 日志的结构版本。 |
| `launcher`、`compose`、`dockerEngine`、`images` | 原生启动所用的 pnpm 或 Node.js、检查时的 Compose 和 Docker Engine 版本，以及本安装所用容器的镜像标识。                                 |

清单逐一读取本次安装中的服务。找不到指定安装、业务迁移中间缺号，或本机程序与启动时的摘要不同，命令会退出并说明原因。可在维护窗口用期望的构建重新启动，再生成清单。在网页中，登录后打开「设置 → 组件状态」可查看平台模块和已配对 Node 的报告。[核对组件状态](pair-a-computer.md#核对组件状态)

社区版已从同一提交在 macOS 的本机 pnpm、本机 Compose 和 Ubuntu arm64 的服务器 Compose 核对版本并办理首次工作。各组合的引擎、数据库结构、代码摘要和浏览器操作见[三种安装的验收清单](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/release-first-use.md#同一发行提交的三种安装)。

在提交 `48a74138` 上，Ubuntu 26.04.1 LTS arm64 的本机 pnpm、本机 Compose 和服务器 Compose 均从同一源码包完成首次使用。三者使用固定版 DSH 0.2.1-rc.2、PostgreSQL 16.15、业务库修订 136 和 Temporal 1.32.2。服务器组合从另一台 Mac 的浏览器完成办理。[实测组合及镜像清单](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/release-first-use.md#48a74138-的三种空安装)

三种安装联验时，将本机的两份清单存为 `reports/release-native.json` 和 `reports/release-compose.json`，再从运行同一组镜像的服务器导出 `reports/server.json`。在能读取本机 Worker 镜像的验收机上运行下面的命令，`--release-dir` 指向本机 pnpm 安装实际使用的构建目录。服务器的组件、工作台、Worker 程序、数据库结构和 Temporal 服务版本须与本机 Compose 相同。宿主机可以使用各自的 Docker 和 Compose 版本。

```sh
node tests/community/compare-release-modes.mjs --evidence reports --release-dir /path/to/release --server-compose reports/server.json
```
