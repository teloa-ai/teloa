# 接入可回查的 HTTP 变化源

平台可以使用只读采集身份，向团队已配置的 HTTP 历史接口发起 GET。团队包里的数据源定义指定外部编号、来源变化时间、撤回标记及业务字段映射。只保存选入团队记录的字段。每个实际来源独立绑定连接、采集账号和同步位置。[数据源与记录归属](../architecture/modules/c8-business-data/sources-and-sync.md)

## 请求和响应

平台请求连接中配置的地址，附带 `limit=256`。首次请求省略 `cursor`，之后传入上次成功提交的同步位置。对于使用 Bearer 的接口，在只读采集账号或连接上选择平台保管的凭据。平台直接请求已配置的地址，并核对响应。包声明为公开访问的接口使用匿名 GET。

```json
{
  "format": "teloa.changes/v1",
  "batchKey": "page-01",
  "nextCursor": "checkpoint-01",
  "hasMore": false,
  "coverage": null,
  "gaps": [],
  "items": [
    {
      "eventKey": "change-301",
      "revision": "v1",
      "order": "301",
      "record": {
        "id": "sample-123",
        "title": "虚构告警",
        "severity": "high",
        "status": "open"
      }
    }
  ]
}
```

- 同一游标重试时，同一页使用稳定的 `batchKey`。同一外部记录的修订使用稳定的 `revision`。只有来源能核实修订顺序时才提供十进制字符串 `order`，否则填写 `null`。上述例子没有来源发生时间，平台会保留未知状态。
- 有数据的页面返回可恢复的 `nextCursor`。还有下一页时将 `hasMore` 设为 `true` 并提供向前推进的游标。一批最多 256 项，响应最多 2 MiB。
- 已核实完整覆盖的时间段可填写 `coverage`，以 ISO 时间表示 `from` 和 `to`。发现来源不可用、历史已过期或区间不完整时，可在 `gaps` 中填写 `period` 与 `reason`。一页中没出现某条记录时，其当前状态继续保留。来源确实撤回时发送带明确撤回标记的新修订。

## 核对同步进度

已登录的用户通过 `GET /api/teams/{team}/sources` 取得本团队的来源号和规则号。对 `/api/teams/{team}/sources/{source}/rules/{rule}/sync` 发起 POST 读取并提交一页。`progress` 的 GET 响应提供当前游标、最近成功时间、最近错误和近期批次覆盖。失败后按原游标继续，可在另外一个来源上独立同步。[平台端集成验证](../../packages/teloa/platform/tests/http-collection.test.ts)

## 只有团队 Node 能访问来源时

在「业务 → 数据来源概览」展开「去连接这个来源」，选择包内的来源定义、连接、只读采集身份，并在「采集位置」选已配对的团队 Node。让该容器的网络能到达来源。需要使用容器已有的 Bearer 凭据时，在对应账号的凭据来源选择环境变量并填写变量名。

点击同步会取得本次读取的编号。Node 离线期间，重复点击返回同一个待办，页面保留已提交游标。Node 恢复后从这个游标读取。可以关闭浏览器，稍后从该来源的同步进度查看结果。`latestJob` 区分等待、完成和失败。环境变量缺失或读取失败时保留原位置，修复配置后可重新同步。

如果远程团队只开放 Node 的监听地址，平台也能通过已有配对执行手动同步和周期采集。部署时只需保证平台可达 Node、Node 可达来源。[监听连接的读取方式](../architecture/foundation/a2-teloa-node/node-protocol.md#通过监听团队-node-回查历史数据源)

平台保管的凭据只交给完成配对的团队 Node 中负责此次读取的 HTTP 连接器。平台把本次请求封装给 Node 的临时公钥，Node 核验平台签名后解封，凭据不入 Agent 会话或 Node 日志。环境自管的凭据由连接器就地读取。大页走带摘要的分块 HTTP 传输，平台核验完整页并提交业务记录后推进游标。[连接器](../../packages/teloa/source-http/src/index.ts) · [Node 传输验收](../../tests/community/node-collection.test.mjs)

## 定时读取和暂停

在「业务 → 数据来源概览」点开一个来源，填写「同步间隔（秒）」并点击「启用周期」。新来源默认由用户手动同步。设置显示已启用后，即使所有浏览器都已关闭，后台也按这个来源自己的游标读取。平台和 Worker 重启后会接续已保存的配置。

「暂停周期」停止后续自动读取，也取消尚未向离线 Node 提供读取参数的自动待办。若用户另外点过「同步」，该次手动请求继续有效。对已取得读取参数的请求，可以回到同步进度核对原结果。恢复周期后从最近一次成功提交的游标继续。

向来源规则的 `/schedule` 发送 PUT 可设置 `enabled`、`everySeconds` 和 `expectedRevision`。首次设置用版本 0；遇到 HTTP 409 时重新获取 `progress` 核对当前版本。进度中的 `schedule.appliedRevision` 反映 Temporal 已接收的版本，`lastTick` 关联到点记录与实际读取回执。业务派活依团队的计划另行判断。[工作台及后台验收](../../tests/community/collection/schedule.mjs)
