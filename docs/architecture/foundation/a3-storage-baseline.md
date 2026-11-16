# A3 存储现状与设计依据

[A3 数据和存储](a3-data-and-storage.md)

本轮以 `ddf2866e` 只读核对源码与配置，不连接数据库、执行迁移、读取实际凭据或运行备份恢复。下列事实不代表七项目标已经实现。

## 静态证据

| 检查点               | 当前可确认的事实                                                                                                                 | 依据                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 业务数据库与内容目录 | 使用 PostgreSQL；资料服务配置独立 data 目录。业务池上限 6、锁池上限 2、语句超时 15 秒是现有参数，不是新的容量承诺                | [database.ts](../../../packages/backend/src/capabilities/database.ts)                                                                                                                                                              |
| 资料与配置版本       | 资料表记录内容摘要与文件路径；团队配置已有版本记录与当前头指针，可作为重构参考，不等于所有领域已统一                             | [markdown-knowledge.ts](../../../packages/backend/src/capabilities/markdown-knowledge.ts)、[team-configuration-revisions.ts](../../../packages/backend/src/work/team-configuration-revisions.ts)                                   |
| 数据演进             | 业务初始化入口与 CLI 数据版本兼容判断并存；需按 A3 编号迁移方向梳理，不由本轮合并编号或改写历史                                  | [initialize-database.ts](../../../packages/backend/src/work/initialize-database.ts)、[data-version.ts](../../../packages/cli/src/data-version.ts)                                                                                  |
| DSH 搜索索引         | 组合配置启用 session-query-sqlite，文件位于 DSH_HOME 下；该索引不等于全部会话原始数据                                            | [cordis.patch.yml](../../../packages/bundle/cordis.patch.yml)                                                                                                                                                                      |
| 凭据提供方           | 凭据提供方、加密信封和主密钥来源已有独立模块；当前算法或来源实现不自动成为 A5 新设计定案                                         | [provider.ts](../../../packages/harness-dsh/src/credentials/provider.ts)、[envelope.ts](../../../packages/harness-dsh/src/credentials/envelope.ts)、[key-sources.ts](../../../packages/harness-dsh/src/credentials/key-sources.ts) |
| 可选记忆             | 叠加配置使用独立 memory-db 与持久化卷；不能据此认为业务主库已经采用 pgvector                                                     | [compose.memory.yaml](../../../compose.memory.yaml)                                                                                                                                                                                |
| 备份机制             | CLI 清单包含数据库 dump、安装信息及 DSH/runtime 路径，明确外部工作目录不包含；存在 pg_dump/pg_restore 接线，不代表本轮已恢复验收 | [maintenance.ts](../../../packages/cli/src/maintenance.ts)                                                                                                                                                                         |

此前草稿中的其他现状沿用[历史实现快照](../baseline-snapshot.md)。旧代码能说明已有机制，不能替代 Compose 目标组合、全部存储的一致性或新架构的验证。

## 公开依据

查阅日期：2026-11-16。

- [PostgreSQL 备份说明](https://www.postgresql.org/docs/current/backup-dump.html)：数据库导出的一致性有自身范围，不同数据库的导出快照也不自动同步；Teloa 还需组织文件和引擎数据的一致性。
- [pgvector 官方项目](https://github.com/pgvector/pgvector)：提供 PostgreSQL 内的向量搜索能力，因此列为需要向量检索时的优先评估方向；尚未决定本项目索引算法、扩展版本或部署镜像。

## 后续验证

实施时分别验证业务版本、迁移兼容、文件关联、索引重建，以及默认组合与已启用增强的数据恢复。凭据要验证密钥恢复路径；数据恢复和在途任务继续执行分别判断。现状中未覆盖的范围不能由本次文档检查推定完成。
