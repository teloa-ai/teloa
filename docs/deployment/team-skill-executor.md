# 为团队环境登记可信执行器

部署者在运行隔离容器的主机上取得执行器公钥，再在已有的平台安装中把它登记给具体团队的环境。这是平台核对执行回执时使用的公钥，团队 Node 有自己的配对身份。[运行许可](../architecture/foundation/a5-execution-environments.md#远程团队运行受管脚本)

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

这一步登记谁能签署执行回执。团队是否已允许这版程序、员工能否运行其中的脚本、主机的实际隔离能力各有自己的核对入口。[团队程序许可](../../openspec/changes/migrate-workbench-interface/evidence/skill-program-permissions.md) · [主机隔离和回执验收](../../openspec/changes/integrate-community-backend/verification/managed-tool-isolation.md)
