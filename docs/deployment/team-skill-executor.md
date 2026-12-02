# 为团队环境登记可信执行器

部署者在运行隔离容器的主机上取得执行器公钥，再在已有的平台安装中把它登记给具体团队的环境。这是平台核对执行回执时使用的公钥，团队 Node 有自己的配对身份。[运行许可](../architecture/foundation/a5-execution-environments.md#远程团队运行受管脚本)

使用标准团队容器时，可让团队 Node 和执行器通过专用 Docker 卷通信。[容器接入步骤](container-executor.md)

## 从执行器主机取得公钥

构建社区版后，从源码目录运行以下命令。选择执行器账号独占的持久目录，保留其中的身份和调用回执。重复使用同一目录会取得同一公钥。

```sh
pnpm community:skill-executor identity --state /path/to/private-executor-state
```

输出只有 `executorKey`。在平台侧准备一份 JSON，把这项公钥与团队已配对的 `nodeId` 填进去。首次登记使用修订号 0。

```json
{
  "nodeId": "<team-node-id>",
  "executorKey": "<executor-public-key>",
  "previousRevision": 0
}
```

## 在平台登记或撤销

用目标安装的数据库配置，从平台运行目录运行 `node lib/server.js register-team-skill-host --team <team-id> < registration.json`。Compose 安装可从源码目录运行以下命令。

```sh
docker compose -f deploy/community/compose.yaml exec -T platform \
  node lib/server.js register-team-skill-host --team <team-id> < registration.json
```

回执列出平台公钥、团队、Node、环境、执行器公钥和本次修订号。用 `team-environment-info --team <team-id>` 可读回当前登记。重复提交可找回相同结果。如果已有新修改，先核对最新修订。撤销时把 `executorKey` 设为 `null`，更换时填写新公钥。两种操作都填写读到的 `previousRevision`。

这一步登记谁能签署执行回执。团队是否已允许这版程序、员工能否运行其中的脚本、主机的实际隔离能力各有自己的核对入口。[团队程序许可](../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/evidence/skill-program-permissions.md) · [主机隔离和回执验收](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/managed-tool-isolation.md)

## 让团队 Node 核对已有回执

在 Unix 宿主上把平台返回的登记回执保存为 `registration-receipt.json`。用生成执行器身份的同一系统账号启动查询进程。以下两个目录使用各自的绝对路径。

```sh
pnpm community:skill-executor serve-receipts \
  --state /srv/teloa/skill-state --socket-dir /srv/teloa/skill-ipc \
  < registration-receipt.json
```

进程输出 `{"ready":true}` 后，将套接字目录以只读方式挂载到团队容器，并把 `TELOA_TEAM_SKILL_RECEIPT_DIRECTORY` 设为容器内的挂载路径。目录归部署者所有，团队 Node 的系统账号需能访问其中的 `receipts.sock`。执行器私有状态目录保存在宿主上。两个目录各自独立。

查询进程以只读方式打开已有回执库。每次领取脚本回执都向原平台核对本次员工授权。Node 校验签名后经原配对连接交回摘要。[跨进程回执实测](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/team-executor-receipts.md)

## 在已登记主机上运行团队脚本

部署者可以用 `serve-scripts` 启动隔离执行和回执查询。使用上面的登记回执、私有目录与套接字目录。如果已有 `serve-receipts` 占用同一目录，先停止该进程。

```sh
pnpm community:skill-executor serve-scripts \
  --state /srv/teloa/skill-state --socket-dir /srv/teloa/skill-ipc \
  < registration-receipt.json
```

主机先用固定镜像验证实际的 Docker 隔离和资源回收，成功后输出 `{"ready":true}`。自定义 Docker 套接字可通过 `--docker-socket` 指定，路径仅交给执行器。团队容器沿用上面的只读套接字目录挂载和环境变量。

一次调用绑定一份程序、脚本和输入摘要。Node 转交宿主生成的查验请求，在原配对连接取得平台签名，再向宿主提交固定版 ZIP。执行器可以运行独立计算，也可以在原团队环境调用脚本声明且员工已获准的应用操作。已有结果可在 `serve-receipts` 下找回。[独立进程运行与回执恢复](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/team-executor-receipts.md#通过同机执行器运行已授权的计算) · [脚本的应用账号与操作范围](../architecture/modules/c9-capabilities/team-dependencies.md#受管技能的应用账号)

## 在员工任务中使用

### 准备应用的程序包

在团队应用详情核验发行者提供的 npm 锁文件。把这一版程序及其依赖的 `.tgz` 原件带到执行器主机，每份文件执行一次以下命令。`--state` 使用该团队执行器登记时的私有目录。

```sh
pnpm community:skill-executor prepare-package --state /srv/teloa/skill-state --file ./application.tgz
```

执行器使用 Docker 私有状态卷时，可[从部署者终端传入原件](container-executor.md#5-把固定版应用原件放入团队执行器)。

命令输出 SHA-512 完整性值和字节数，可与锁文件逐项比对。保存原件时只复制文件。员工实际调用后，执行器按获准版本的锁读取原件并再次核对，在隔离容器中离线安装。缺文件或摘要不符时，补齐同一版原件后再办理。程序准备、团队运行许可与员工的操作授权分别生效。[应用准备与员工授权](../teams/extension-preparation.md)

### 核对本地 MCP 的工具

对免凭据的固定版 stdio MCP，在团队应用详情核验依赖锁、允许该版本运行，并在团队执行器备齐锁定的包。点「测试连接 · MCP」，再点「测试连接」。页面显示程序实际列出的工具及定义。检查失败时仍可查看同一次安装上次成功取得的清单和时间。

在员工的工具权限里选定应用、实际工具和该员工的账号，再点「授予工具权限」。撤销程序运行许可后，原安装对应的工具不能继续使用。平台与 Node 任一方主动连接均可完成检查。远程团队只需要已有的配对网络通道。[实测记录](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/managed-application-programs.md#本人核对两种连接方向的本地-mcp)

员工办理任务时可连续使用已授予当前账号的读取操作。同一任务、账号和版本共用一个隔离进程，任务结束、会话到期或最后一项读取授权被撤回时关闭。工具回执中断时，员工用原编号和原参数查询结果。本人在应用详情可以核对这一版最近一次经执行器签名的回执时间。

### 给员工 CLI 配置环境自管账号

对声明使用环境凭据的读取型 CLI，在员工工具授权里选择一个「环境变量」账号，并在团队 Node 上配置该账号登记的变量。变量名须与应用读取的名称一致。应用程序、账号和操作仍需分别授权。平台与 Node 须协商到协议 6。[协议版本](../architecture/foundation/a2-teloa-node/node-protocol.md)

程序依赖安装完成后，执行器才向已配对的 Node 领取本次调用所需的变量。变量缺失时，员工收到 `runtime_credential_missing`，本次调用尚未启动。补配后沿用原调用编号。回执丢失时也使用原编号核对，已完成的结果可在移除变量后找回。程序若直接输出该秘密，回执标记输出已隐藏。[凭据来源与可见范围](../architecture/foundation/a2-teloa-node/access-and-credentials.md#凭据来源与使用node-d06)

### 从工作台核对执行器

本人从团队技能的固定版本或团队应用的程序详情点「核对执行器」。平台沿团队 Node 当前的配对连接向已登记的执行器查询。只启动 `serve-receipts` 时显示「只提供回执查询」。使用 `serve-scripts` 时，执行器重新读取 Docker 的资源限制能力和固定镜像状态，成功后返回启动时隔离实测的时间。页面分别列出本次核对和隔离实测的时间。Docker 或镜像检查失败时会说明执行器已响应、隔离条件尚待核实。Node 离线或执行器未响应时可在恢复后重新核对。[协议版本](../architecture/foundation/a2-teloa-node/node-protocol.md#身份与消息)

### 给员工授权

本人在团队技能页核验原件、允许该版本运行，再到员工工具设置中勾选要交给该员工的脚本。交办一项任务后，员工可从当前授权清单选择独立计算。假如这时撤销权限，员工已经打开的任务也会在下次调用时收到拒绝。重新授权后，需要从清单重新取得当前版本和授权。只启动回执查询进程时，新交办的普通任务仍可提交报告。[员工任务实测](../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/team-executor-receipts.md#从员工的项目任务运行脚本)
