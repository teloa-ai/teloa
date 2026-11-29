# 社区版 Compose 安装的备份与恢复

在维护窗口内停写一次，可以把整套数据库、已交付的文件、助手及各团队的容器数据恢复到同一时点。取回原报告后，还要单独核对在途任务及外部回执。

## 准备维护窗口

使用原部署的软件版本、镜像和 PostgreSQL 架构进行本次还原。下列命令从项目根目录执行。示例用 `SOURCE_PROJECT`、`DEST_PROJECT` 区分原安装和一个空的新安装。数据备份中含数据库口令、Node 身份和工作文件，请选择受保护的存储。平台业务凭据的主密钥另行保管。

备份会收集标准 Compose 的九个持久卷，以及本部署通过「准备团队环境」建立的每一对状态卷和工作卷。PostgreSQL 卷包含业务库、Temporal 持久化库、可见性库和 WAL。助手和团队状态卷保存各自的 Node 日志库及 DSH 原生资料。标准部署配置随备份保存。另有 Compose 覆盖文件、环境配置或工具配置时，用 `--config 文件` 逐份加入，保留部署时的引用关系。

已接入可信执行器的团队还需停止执行器并单独保管其私有状态卷和登记回执。恢复团队环境时重新接入通信卷。[团队容器的执行器接入与恢复](container-executor.md)

配对在其他电脑上的 Node 由该电脑的维护人停机并备份其日志库、DSH 数据和需要保留的工作目录。外部来源、外部工单、另行托管的可选组件以及用户自管环境变量，按各自的存储位置安排恢复。

1. 停止接收新工作，让不能安全中断的动作先办完。记下需要核对的任务号、执行号和原目标。
2. 停止已准备的团队容器，以及平台、助手、Worker、Temporal 和数据库。保留已有容器和卷，直至备份完成。额外配对的设备在核对结束前保持离线。

   ```sh
   SOURCE_PROJECT=teloa-community
   docker ps -q --filter "label=ai.teloa.project=$SOURCE_PROJECT" |
     while IFS= read -r id; do docker stop -t 45 "$id"; done
   docker compose -f deploy/community/compose.yaml -p "$SOURCE_PROJECT" stop -t 45 worker assistant platform
   docker compose -f deploy/community/compose.yaml -p "$SOURCE_PROJECT" stop -t 45 temporal
   docker compose -f deploy/community/compose.yaml -p "$SOURCE_PROJECT" stop -t 60 database
   ```

3. 填写新的备份目录和单独的密钥文件路径。两者的上级目录应预先准备好。需要从现有密钥托管位置另行恢复时，可省略 `--key-file`。有平台主密钥的备份仍会记录它的指纹。

   ```sh
   BACKUP_DIR=/protected/backups/teloa-point-01
   RECOVERY_KEY=/separate-protected-storage/teloa-point-01.key
   pnpm community:recovery backup --project "$SOURCE_PROJECT" --directory "$BACKUP_DIR" --key-file "$RECOVERY_KEY"
   pnpm community:recovery verify --directory "$BACKUP_DIR" --key-file "$RECOVERY_KEY"
   ```

备份检查各卷的占用状态及 PostgreSQL 的正常停机标记，保存各卷和配置文件的 SHA-256，最后写入 `manifest.json`。其中 `stoppedAt` 是确认停写的时间，`sourceImages` 是原安装实际使用的镜像标识。把备份目录及分开保存的主密钥妥善保管。文件系统级备份必须完整保留整个 PostgreSQL 实例。[PostgreSQL 16 文件系统级备份](https://www.postgresql.org/docs/16/backup-file.html)

## 在独立安装还原

1. 使用可信来源的备份，准备原版本的发行文件、镜像和相同的配置。用户另行加入的文件保存在 `configuration/extra-序号/` 中，按原部署引用的位置放置。选择一个空的 Compose 项目名。若原安装仍在使用相同的对外账号和 Node，安排好切换时间，避免两个平台同时派活。
2. 校验文件并还原到新卷。遇到已有卷、不同的数据库镜像、错误的主密钥或损坏的归档，命令会报告原因。成功返回 `restored-stopped`，服务由维护人启动。

   ```sh
   DEST_PROJECT=teloa-restored
   pnpm community:recovery restore --project "$DEST_PROJECT" --directory "$BACKUP_DIR" --key-file "$RECOVERY_KEY"
   docker compose -f deploy/community/compose.yaml -p "$DEST_PROJECT" up -d --wait database platform
   ```

3. 用原账号登录，核对已办任务、批准人、报告版本、证据和正文。若缺少主密钥，可以省略 `--key-file` 取回业务记录。命令会显示 `required-separately`。依赖该主密钥的凭据暂时不可使用。找到正确的密钥后，可在另一个空项目重新还原。
4. 核对原目标、当前授权和外部服务是否可达，再启动其余服务。将 `TEAM_ID` 设为要恢复工作的原团队号，按团队重新准备，平台会核对其公钥并接回原工作卷。

   ```sh
   docker compose -f deploy/community/compose.yaml -p "$DEST_PROJECT" up -d --wait
   pnpm community:team-environment --project "$DEST_PROJECT" --team "$TEAM_ID"
   ```

5. 用原执行号核对等待批准或等待回执的工作，检查外部服务上的原记录。仍待本人批准的工作继续等候。对结果不确定的操作，先查询原目标。取回原回执后，将它关联到原操作。

## 单独恢复执行器上的团队扩展

此节保留前期试验步骤。社区版首发部署与恢复跳过此节。

独立 DSH 扩展宿主把安装状态、启停选择和扩展写入的文件保存在执行器所在 Docker 引擎的状态卷。为每个要保留的版本分别备份。在与平台相同的维护窗口停止对应扩展宿主和调度它的控制器，直至备份结束。保留原安装标识、团队、环境、扩展版本及发行文件，后续用它们定位同一个扩展。

从发行目录运行以下命令。先选择执行器使用的 Docker 引擎，按原安装标识列出状态卷。从对应宿主的挂载清单核对卷名，选中要备份的一卷。第一次操作前，用发行版的 Compose 配置拉取备份辅助镜像，或从原安装离线载入该镜像。

```sh
INSTALLATION_ID='<原执行器安装标识>'
docker volume ls -q --filter "label=ai.teloa.extension.installation=$INSTALLATION_ID" \
  --filter 'label=ai.teloa.extension.role=state'
STATE_VOLUME='<本扩展原状态卷的完整名称>'
EXT_BACKUP='/protected/backups/team-extension-point-01'
docker compose -f deploy/community/compose.yaml pull initialize
node deploy/community/recovery/extension-state.mjs backup \
  --installation "$INSTALLATION_ID" --volume "$STATE_VOLUME" --directory "$EXT_BACKUP"
node deploy/community/recovery/extension-state.mjs verify \
  --installation "$INSTALLATION_ID" --volume "$STATE_VOLUME" --directory "$EXT_BACKUP"
```

备份目录由命令新建，只允许所有者访问。校验可离线运行。恢复时，在目标执行器主机选择尚无该卷的 Docker 引擎，保持控制器停止。从可信备份执行以下命令，再由控制器按平台当前许可接回原团队及版本。

```sh
node deploy/community/recovery/extension-state.mjs restore \
  --installation "$INSTALLATION_ID" --volume "$STATE_VOLUME" --directory "$EXT_BACKUP"
```

`restored-stopped` 表示原卷名和数据已经恢复，扩展宿主仍然停止。本人从管理页核对启停选择和宿主实际状态后再使用。[扩展宿主接入](container-executor.md#准备独立的-dsh-扩展宿主镜像)
