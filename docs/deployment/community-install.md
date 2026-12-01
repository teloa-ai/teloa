# 安装 Teloa 社区版

解压源码包，进入含有 `release-manifest.json` 的目录。清单列出这份包的 Git 提交、组件版本、依赖锁和随附团队目录的 SHA-256。首次构建需要能取得锁定的依赖和 Docker 镜像；已备好依赖缓存与镜像时可以离线使用。包内自带正式安全运营团队和虚构示例数据。

在准备用来启动 Teloa 的终端运行 `docker info --format '{{.ServerVersion}}'`。看到服务端版本后再启动。若提示连接失败或权限不足，先核对当前终端使用的 Docker 上下文、服务状态和账号权限。

在本机从源码构建镜像时使用 Docker BuildKit。先运行 `docker buildx version` 检查构建插件，再运行 `docker compose version` 检查 Compose。用 pnpm 启动并采用默认镜像名时，首次准备团队会检查本机镜像，缺少时用 BuildKit 构建。构建失败时，先看终端的 Docker 输出；修复后重新准备同一团队。直接载入已构建的发行镜像可以跳过构建步骤。

平台、Node、Worker 和受管工具执行器镜像的 `/usr/share/doc/teloa/` 目录包含发行附带的许可、版权声明、商标说明及 `third-party-licenses/` 文件。声明中引用的源码路径可在同版源码包里查阅。

## 在个人电脑上启动

准备 Node.js 24、pnpm 11.7.0 和本机 Docker。在解压目录执行以下命令，将最后一个路径换成希望助手使用的项目目录。

```sh
pnpm install --frozen-lockfile
pnpm community:start --workspace /path/to/project
```

需要在启动服务前验证构建时，在安装依赖后运行 `pnpm build`。该命令从解压目录编译本次发行的组件。

个人助手使用当前系统账号。它能使用该账号可读写的文件、凭据和已有 Docker 权限。业务团队各自使用独立的工作容器。

打开启动终端显示的工作台地址。在另一个终端进入同一解压目录，执行 `pnpm community:setup-code`，使用显示的一次性初始化码设置密码。以后用设置的密码登录。通过 `--state` 选择安装目录时，启动与取码使用同一目录。

## 用 Compose 启动

在解压目录启动服务，再读取初始化码。根目录的 Compose 入口引用 `deploy/community/compose.yaml`，两者使用同一个项目名和数据卷。也可以用 `docker compose -f deploy/community/compose.yaml` 显式选择这套安装。

```sh
docker compose up -d --build
docker compose exec -T platform node lib/server.js setup-code
```

默认在本机打开 `http://127.0.0.1:3000`。助手使用自己的工作容器。通过工作台选择随附示例，或从同一份包添加正式团队。正式团队初始没有业务记录和账号绑定。

## 让助手使用一台电脑

需要从 Compose 工作台操作宿主电脑，或从服务器上的工作台操作自己的电脑时，在目标电脑上解压同版源码包，打开包内的 `docs/deployment/pair-a-computer.md`。按手册在目标电脑生成身份文件，在工作台确认并下载配对文件，然后在目标电脑运行页面给出的连接命令。

## 开始办理工作

在「设置 → 关于」可以填写反馈，点「确认发送」后才会提交。在启动 pnpm 或 Compose 前设置 `TELOA_MANUAL_FEEDBACK=false` 可以关闭反馈表单。工作台仍可下载本地诊断和查看联系方式。

在工作台设置中配置模型。在团队详情复制新团队的编号。本机 pnpm 安装可从解压目录运行 `pnpm community:team-environment --native ~/.teloa/community --team <team-id>`。Compose 安装可在装有 Node.js 24 的宿主机运行 `node deploy/community/prepare-team-environment.mjs --team <team-id>`；使用自定义 Compose 项目名时追加 `--project <name>`。

首装默认不启用可信执行器。团队需要运行受管 CLI、stdio MCP 或技能脚本时，由部署者按发行包内的 `docs/deployment/container-executor.md` 准备、登记和启动。在首次为该团队准备容器时追加 `--executor-ipc` 可预留通信卷。

首次使用本地语音前，本机 pnpm 安装执行 `pnpm community:prepare-voice`。Compose 安装执行 `docker compose exec -T assistant node /opt/teloa/node/lib/cli.js prepare-voice`。准备命令会校验下载的模型，后续转写可以在本地完成。

## 核对正在运行的版本

在维护前可以先从解压目录保存当前安装的版本清单。本机 pnpm 安装运行 `pnpm --silent community:versions --native "$HOME/.teloa/community" > release.json`，自定义安装换成启动时的状态目录。Compose 安装在装有 Node.js 24 的宿主机运行 `node deploy/community/release-versions.mjs --project teloa-community > release.json`，自定义项目换成实际项目名。清单列出运行组件、各自使用的 Teloa 代码及数据库结构版本。

## 备份和恢复 Compose 安装

从解压目录打开 `docs/deployment/backup-and-recovery.md`。手册给出停写顺序、单独保存主密钥的方法，以及如何在空的 Compose 项目中还原，再按原任务号核对审批和外部回执。
