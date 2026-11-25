# C4 对话和协作群

[架构总览](../../architecture-design.md) · [产品原文 2.8](../../product/concepts/teams-and-work.md#28-协作群) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c4-group-history/design.md#决策记录)

**C4 已定稿（2026-11-19）。** 对话归属、工作目录和协调员工的职责沿用产品约定。跨团队协作群只共享明确放入群里的内容和资源。[产品 2.5](../../product/concepts/teams-and-work.md#25-对话) · [跨团队共享](../../product/concepts/teams-and-work.md#21-业务团队)

前置议题：[B3](../core/b3-execution-runtime.md)、[B4](../core/b4-context-and-memory.md)。

## 群历史设置（C4-D01）

每个协作群都有自己的「新成员可见群历史」开关。新建群默认关闭，成员只能看到本次入群后的群消息。需要让成员回看更早的讨论时，用户在该群开启。

## 设置变更与重新入群（C4-D02）

开关变更立即对该群当前所有成员生效。开启后，已经在群里的成员也能回看入群前的消息。关闭后，每位成员只能查看自己最近一次入群后的消息。成员退群时失去经该群查看、搜索和接收群消息的权限。重新加入时，以这次入群为起点，按群当前设置判断。

例如，员工周二入群。周三开启群历史后，可以补看周一的讨论。周四关闭后，只能看到周二入群后的消息。如果周五退群、周六重新加入，开关仍关闭时，只能看到周六这次入群后的消息。此时再开启，也可以回看离群期间的群消息。

平台在读取历史、搜索、断线补读和向员工提供群对话上下文时，按同一可见范围返回消息。打开消息里的附件或成果时，另行核对该资源的当前权限。[B0 领域授权](../core/b0-domain-contract.md#可见范围在哪里检查) · [D1 工作台](../entrypoints/d1-workbench-architecture.md#浏览器接口)

群历史、成员设置、资料附件和消息引用已通过平台、Firefox 和员工 Node 联调。[使用协作群](../../teams/group-discussions.md) · [R06 分项验收](../../../openspec/changes/integrate-community-backend/verification.md#r06-协作群历史与任务引用--2026-11-22)

## 群内上传的文件

本人在输入框选择、拖入或粘贴本地文件。平台按上传的字节校验完整性，保存群归属和固定版本。普通文件保留原字节，图片允许归一化，下载使用实际交付内容的摘要。文件名和版本跟随群消息，上传与发消息分别有重试回执。

本人在群内逐件授权员工。员工从群里打开文件，需要仍是群成员、当前能看到引用它的消息，并持有这件文件的授权。退群结束该员工经由本群得到的文件授权。本人撤回文件后，本人和员工打开原链接均失去访问，平台保留已存字节。报告的版本和接收方沿用成果发布规则。[附件接口实测](../../../openspec/changes/integrate-community-backend/verification/group-files.md)

## 已定节点协作边界

按 [NODE-D04](../foundation/a2-teloa-node/execution-and-data.md#员工协作node-d04)，个人对话与员工执行共用节点接入，保留独立身份和上下文。员工及跨团队业务协作由平台传递消息、任务和成果引用，并检查权限；不通过互读其他会话目录共享上下文。这是平台组织协作的方式；[NODE-D11](../foundation/a2-teloa-node/alignment-review.md#同团队共享环境node-d11)允许同团队共享环境中的会话文件在系统权限下可接触，不再将前述协作方式描述为环境内员工隔离保证。DSH 内部子代理与业务员工协作分别处理，平台可见历史、流式消息及统一权限入口已在[工作台设计](../entrypoints/d1-workbench-architecture.md)与[领域契约](../core/b0-domain-contract.md)定义。

IM 群绑定按 D2 的启动条件处理，用户明确需要对接时再展开。[D2 IM 渠道](../entrypoints/d2-im-channels.md)
