# Verification

验证对象是从 `e06ab7d0` 起的架构文档变更。NODE-D13 对应节点协议和地基条款，B4-D01 至 D04 对应四份专题，B5 对应待确认讨论稿。检查范围包括变更文件、相互引用、确认来源与讨论状态。

## 2026-11-18 文档核验

| 检查                                                                                                                            | 结果                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openspec status --change finalize-b4-and-node-transport --json` 和 `openspec validate finalize-b4-and-node-transport --strict` | 三份规划文档齐备，文档类变更跳过能力增量，单项严格校验通过。                                                                                                    |
| `openspec validate --all --strict`                                                                                              | 归档前校验 2 个活动变更和 1 份现行规范，全部通过。                                                                                                              |
| `python3 /tmp/teloa-b4-transport-check.py`（本轮临时检查）                                                                      | 限定 31 个变更文件为架构、产品文档和本变更记录。核对 NODE-D13、B4 四项决议、B5 四项待确认建议、历史决议编号，以及 489 处出链和 325 处入链的本地路径与标题锚点。 |
| `git diff --check e06ab7d0` 与 `pnpm check:quality --base e06ab7d0`                                                             | 空白与格式检查通过。核对 `packages/device-gateway/package.json` 及执行器现有导入，仓库已依赖 `ws`。                                                             |

`openspec archive finalize-b4-and-node-transport --yes --skip-specs --json` 完成文档变更归档。归档后复查实际路径与标题锚点，结果相同。再次执行 `openspec validate --all --strict`，剩余的 1 个活动变更及 1 份现行规范均通过。

运行时验证留到后续实施，包括 WS/WSS 配对互通、重连重放、关键词检索效果、记忆撤回和 Hindsight 离线恢复。B5 的四项建议尚未进入实施。
