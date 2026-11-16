# A4 身份与登录现状依据

[A4 原则](a4-identity-and-tenancy.md) · [登录与会话](a4-login-and-sessions.md)

本轮静态核对日期：2026-11-16；代码基线：`11738773`。只读取源码与配置，没有运行登录、权限、数据库迁移或安全测试；以下证据不能替代 A4 目标验收。

## 当前源码能说明什么

| 范围         | 静态证据与限制                                                                                                                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 个人空间     | [空间契约](../../../packages/contract/src/business-spaces.ts)区分 personal/team，[业务服务](../../../packages/backend/src/work/business-spaces.ts)按 owner_id 引导个人空间并约束唯一性；这是现有数据组织，不要求新架构沿用全部旧字段和界面 |
| 网页入口     | [runtime-webserver.ts](../../../packages/cli/src/runtime-webserver.ts)包装 DSH webserver 并接入运行准入；这个入口本身不能证明部署账号、密码登录与会话管理已实现                                                                            |
| 运行准入     | [work-access.ts](../../../packages/backend/src/work/work-access.ts)定义由服务端持久身份构造的请求与准入策略；该机制负责运行能力准入，不能当作完整的用户、团队和资源授权                                                                    |
| 执行会话分类 | [execution-session-identity.ts](../../../packages/contract/src/execution-session-identity.ts)识别保留的执行会话编号，明确不替代归属和执行权限核验；会话编号不是授权凭证                                                                    |

## 历史记录与已定目标

[历史快照](../baseline-snapshot.md)保留 `ccfdb5eb`（2026-11-13，评估于 2026-11-14）的口径：owner 归属、多种执行者、个人工作空间以及网页令牌入口。旧稿中的 twin 已由产品决定并入 Teloa 助手，不能由历史枚举反推产品继续支持分身。

A4 本轮确认的是统一登录、执行身份与访问边界。是否已经覆盖每个入口、每张表和每条后台路径，需要实施时逐项核验；本次不作“已有统一鉴权”或“登录验收通过”的结论。

## 公开参考

[OWASP 授权指南](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)建议在服务端对每次请求执行一致的权限检查，可作为 A4-D05 的实现参考。它不替代本项目的产品边界、用户确认或具体实现验证。
