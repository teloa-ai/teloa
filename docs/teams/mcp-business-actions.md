# 为团队包接入可回查的 MCP 动作

以登记备注为例。员工提出写入申请，用户批准后，团队的 Node 调用备注服务，再按原操作编号查回备注编号。采用这种业务动作时，包作者选定一项写工具和一项只读工具。普通远程 MCP 应用可以单独在工作台核对工具清单。[团队准备与工具授权](team-preparation.md#核对远程-mcp-应用的工具)

## 团队包如何声明

在 `application` 的 `definition` 中选 `transport: "mcp"` 和 `mcpTransport: "streamable-http"`。`tools` 中的名称与服务公布的名称逐字匹配。以下是备注应用的两项工具。

```json
[
  { "key": "Append.Note", "title": "登记备注", "action": "write", "lookup": "Find_Note" },
  { "key": "Find_Note", "title": "核对备注", "action": "read" }
]
```

在 `business-action` 资源中声明这份应用的固定版本依赖，`definition.application` 填依赖名，`definition.tool` 填 `Append.Note`，`definition.confirmation` 填 `per-call`。初次接入时，先在团队应用里测试连接，分别给经办员工授权这两项工具。读取工具清单使用应用连接的凭据。调用工具使用该员工获准账号的凭据。[业务包中的应用和业务动作](../architecture/modules/c10-distribution/team-package-resources.md)

## 备注服务如何返回可核对的结果

| 调用          | 服务接收的参数                                     | 服务应当做什么                                                                                                                                                          |
| ------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Append.Note` | 字符串 `operationId`、`digest` 及对象 `parameters` | 保存原操作编号和摘要，以编号关联唯一一条备注。`parameters.source` 是原任务及来源版本的标识，`parameters.content` 是批准过的业务字段。                                   |
| `Find_Note`   | 同一对 `operationId` 和 `digest`                   | 按原操作查询，使用 MCP 结果的 `structuredContent` 返回原 `operationId`、原 `digest` 和非空字符串 `receipt`，例如备注编号。此工具声明 `annotations.readOnlyHint: true`。 |

这是 Teloa 能核对这类业务动作所需的输入与回执约定。目标服务通过 MCP 的 `tools/list` 公布输入和只读标记，两项工具均通过 `tools/call` 调用。团队包和员工授权共同决定实际可用的工具。[MCP 工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

收到写入响应后，只有查询返回匹配的编号、摘要和回执，工作台才显示完成。写入后连接中断，恢复时只查原目标。服务返回另一份摘要、查询授权失效或原目标不可用时，任务保留为待核对。[R04 审批与外部动作](../architecture/foundation/a7-refactor-plan/tasks-and-plans.md)
