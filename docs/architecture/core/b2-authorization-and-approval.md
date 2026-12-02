# B2 授权和审批（产品议题 10、13）

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md) · [工具授权与审批时序图](../diagrams/tool-approval.md)

五项原则于 2026-11-17 定稿。当前已验证团队应用经本人批准后执行，以及私人助手在单独委托内审核已核验的工具。其他资源与入口的进度按各自的实施批次记录。[团队动作与本人批准](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification.md#r04-团队应用批准与回执核对--2026-11-22) · [工具代批联验](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/delegated-tool-approvals.md)

前置议题：[A4](../foundation/a4-identity-and-tenancy.md)、[A5](../foundation/a5-security-foundation.md)、[B1](b1-resource-versioning.md)。

## 直接沿用的边界

- 审批指 Agent 使用工具权限时的批准；采用业务修改、项目调整、额度请求、验收分别按产品既有规则处理。
- 平台核验身份、资源、节点归属及凭据使用权，保存有效批准依据；Node 复核可信执行授权，节点自报批准不能代替平台决定。见 [Node 接入与凭据](../foundation/a2-teloa-node/access-and-credentials.md)。
- 同团队员工可以共用环境，不承诺其可访问的文件、会话和凭据相互隔离；平台受控入口仍按主体检查，不自动开放跨团队或跨用户访问。
- Shell 按普通工具授权，不分析内部命令或脚本，不在此层做网络访问控制。默认平台托管业务凭据通过平台工具使用；明确选择环境自管时按实际环境权限使用，不自动切换凭据来源。见 [NODE-D11、D12](../foundation/a2-teloa-node/alignment-review.md)。

用户手动终端按实际目标使用本机账号或团队容器内 root，Agent 的环境内完全访问不改变业务工具的授权和批准。见 [A5-D18、D19](../foundation/a5-terminal-and-agent-permissions.md)。

## 五项已定方向

| 专题                                                                 | 结论                                                                                                           |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [资源修改授权（B2-D01）](b2-authorization/resource-authorization.md) | 同时检查工具与目标资源权限；普通文档和配置可以预先授权，编辑自身不包含扩权；员工提交的业务修改初期仍由用户采用 |
| [工具执行与审批（B2-D02）](b2-authorization/tool-approval.md)        | 已授权工具以直接执行、每次确认为主；Shell 同规则，不要求每次调用都由模型审查                                   |
| [助手代批（B2-D03）](b2-authorization/delegated-approval.md)         | 代批单独限定范围与期限，不可自批；平台受控的指定高影响操作由用户亲批                                           |
| [批准有效性（B2-D04）](b2-authorization/approval-lifecycle.md)       | 批准绑定具体操作，实质变化重确认；默认单次，可过期和撤销；未知外部结果先核对                                   |
| [必要记录与呈现（B2-D05）](b2-authorization/approval-records.md)     | 能追溯谁申请、谁批准、批准什么和执行结果；已代批事项不重复成为用户待审批项                                     |

确认人：用户，2026-11-17。原话：“ok，B2 就按这五条来，整理定稿后进入 B3，已经定过的内容直接沿用，企业版细节先不展开。”对应紧邻的五条建议，完整范围与替代关系见[本轮决策记录](../../../openspec/changes/archive/2026-11-17-finalize-b2-authorization-approval/design.md#决策记录)。

产品 2.13 原先保留的候选材料由上述原则替代；此前只是讨论材料，不能将其中“额度代批”等例子当作既定授权。产品 3.4 的对话编辑能力保留，并补齐修改与提权的区别。

## 后续分工与实施边界

[B3](b3-execution-runtime.md) 已确认采用 Temporal 及六项运行原则，沿用本议题的批准边界；任务、额度、排队、暂停、断线与恢复的具体接入和验证留后续；[B7](b7-observability-and-audit.md) 承接后续记录呈现，C3/C8 承接助手与业务数据功能。接口、规则存储与具体超时时长按 A6 随功能设计。

安全专项及其他待明确事项见[实施条件](../implementation-conditions.md)。

执行中的批准申请与决定使用[执行接口](../foundation/a1-execution-contract.md)。历史、SSE、搜索与附件下载在平台共享[资源可见性检查](b0-domain-contract.md#可见范围在哪里检查)。
