# 为团队容器接入可信执行器

适用于用 pnpm 或 Compose 启动的平台。团队 Node 与执行器两个容器位于同一个 Docker 引擎。平台仍通过该团队原有的 Node 连接核对状态。下面的步骤接通已登记执行器的回执查询。

## 1. 准备本团队的通信卷

从当前版本的源码或社区发行包根目录构建执行器镜像。

```sh
docker build -f deploy/community/Executor.Dockerfile -t teloa-executor:community .
```

设置正式团队的编号，为该团队首次准备容器。

```sh
TEAM_ID='<team-id>'
node deploy/community/prepare-team-environment.mjs --team "$TEAM_ID" --executor-ipc
```

pnpm 安装追加 `--native <安装目录>`。自定义 Compose 项目追加 `--project <项目名>`。输出中的 `nodeId` 用于登记，`executorVolume` 是这支团队专用的通信卷。以后再次运行原准备命令会保留该挂载。

Docker 在创建容器时确定挂载。如果已有团队容器只有状态卷和工作卷，命令会提示需要重建。安排维护窗口，先让在途工作收尾，备份并核对团队编号、两个卷和原配对身份。由部署者停止并移除这一个团队容器，保留原卷，再带 `--executor-ipc` 运行准备命令并核对返回的 Node 编号。

## 2. 登记执行器公钥

填入上一步输出的卷名，为执行器选择独立的私有状态卷。部署者保管这个卷，其中保存执行器身份和调用回执。

```sh
IPC_VOLUME='<executorVolume>'
STATE_VOLUME="${IPC_VOLUME}-private"
docker volume create "$STATE_VOLUME"
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --mount "type=volume,source=$STATE_VOLUME,target=/var/lib/teloa/executor" \
  teloa-executor:community identity --state /var/lib/teloa/executor
```

把输出的 `executorKey` 和上一步的 `nodeId` 写入 `registration.json`。首次登记填写 `previousRevision: 0`。

```json
{ "nodeId": "<nodeId>", "executorKey": "<executorKey>", "previousRevision": 0 }
```

Compose 安装在同一项目运行以下命令。如准备容器时指定了 `--project`，这里也给 `docker compose` 加上 `-p <同一项目名>`。保留平台返回的登记回执。

```sh
docker compose -f deploy/community/compose.yaml exec -T platform \
  node lib/server.js register-team-skill-host --team "$TEAM_ID" \
  < registration.json > registration-receipt.json
```

pnpm 安装指向正在使用的安装目录。平台从这份安装的配置读取数据库连接。

```sh
node deploy/community/native.mjs register-team-skill-host \
  --state ~/.teloa/community --team "$TEAM_ID" \
  < registration.json > registration-receipt.json
```

## 3. 启动并核对

```sh
docker run --rm -i --name "teloa-receipts-$TEAM_ID" \
  --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --mount "type=volume,source=$STATE_VOLUME,target=/var/lib/teloa/executor" \
  --mount "type=volume,source=$IPC_VOLUME,target=/run/teloa/executor" \
  teloa-executor:community serve-receipts \
  --state /var/lib/teloa/executor --socket-dir /run/teloa/executor \
  < registration-receipt.json
```

进程输出 `{"ready":true}` 后，在团队技能或应用程序详情点「核对执行器」，应看到「只提供回执查询」。执行器在通信卷内创建 Unix 套接字，团队 Node 以只读方式挂载该卷。团队的文件和状态、执行器的私钥及回执库各自独立。

用 `docker stop "teloa-receipts-$TEAM_ID"` 正常停止。重新启动时使用同一状态卷和登记回执。社区版冷备份收录团队工作卷和 Node 状态卷，通信卷只存运行中的套接字。单独备份执行器私有状态卷和登记信息。恢复到另一安装后重新准备通信卷，并核对恢复出的身份与登记。

## 4. 需要运行受管脚本时

部署者可以让同一个执行器运行已授权的固定版程序。先在执行器所在的 Docker 引擎准备脚本运行镜像。当前发行的 Compose 初始化服务和脚本执行器使用相同的固定镜像，pnpm 安装也可在发行包根目录执行下列命令预取。离线主机需预先导入相同摘要的镜像。

```sh
docker compose -f deploy/community/compose.yaml pull initialize
```

停止回执查询进程后，用下面的命令把本机 Docker 引擎的管理接口交给可信执行器。团队 Node 仍然只取得通信卷。Docker 套接字的组号按引擎看到的实际文件读取。命令适用于通过 `/var/run/docker.sock` 提供本地引擎的部署。

```sh
SOCKET_GROUP=$(docker run --rm --network none --read-only --cap-drop ALL \
  --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock,readonly \
  --entrypoint stat teloa-executor:community -c %g /var/run/docker.sock)

docker run --rm -i --name "teloa-executor-$TEAM_ID" \
  --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --group-add "$SOCKET_GROUP" \
  --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock,readonly \
  --mount "type=volume,source=$STATE_VOLUME,target=/var/lib/teloa/executor" \
  --mount "type=volume,source=$IPC_VOLUME,target=/run/teloa/executor" \
  teloa-executor:community serve-scripts \
  --state /var/lib/teloa/executor --socket-dir /run/teloa/executor \
  < registration-receipt.json
```

执行器启动时用固定镜像运行隔离检查。工作台再次核对后会显示脚本能力及检查时间。需要运行的程序原件、团队运行许可和员工工具授权仍分别配置。

「设置 → 平台扩展」中的启停由独立的扩展控制器提供。默认 pnpm 和 Compose 安装完成上述步骤后，尚未接入控制器的扩展仍显示「待核对」。已接入的安装可在同一管理页分别查看启用选择和宿主实际状态。

## 准备独立的 DSH 扩展宿主镜像

此节保留前期试验步骤。社区版首发部署与恢复跳过此节。

在执行器使用的 Docker 引擎上，进入这一版社区源码包的根目录运行以下命令。构建沿用包内 Node 适配器的 DSH 固定版本。命令会核对扩展宿主入口、运行账号和协议标记，并输出本机镜像 ID（`sha256:…`）。部署者可把该 ID 交给可信扩展控制器。

```sh
node deploy/community/prepare-extension-image.mjs
```

本步骤只准备镜像。具体团队的扩展仍须登记运行环境、核验扩展包、取得许可并接入控制器，管理页才能报告实际启停状态。
