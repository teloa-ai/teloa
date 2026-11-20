# D4 员工各自的电脑（议题 12 的一部分）

[架构总览](../../architecture-design.md) · [产品原文第 5 节](../../product/feature-scope.md#员工电脑) · [确认记录](../../../openspec/changes/archive/2026-11-19-defer-d4-and-d6-entrypoints/design.md#决策记录)

**D4 暂缓（D4-D01，2026-11-19）。** 只有用户明确需要员工电脑时，才讨论具体方案并安排开发。

## 已定的执行环境边界

平台部署位置与任务执行位置分别确定。助手和各团队各有独立的默认环境，同团队员工可共用。本团队可选用满足隔离要求的其他目标，任务开始时绑定实际环境。真实设备需配对授权，查看屏幕和操作桌面按各自权限执行。已有的浏览器操作、电脑操作按产品 6.2 默认关闭、按需启用。[Teloa Node 执行与数据](../foundation/a2-teloa-node/execution-and-data.md#团队员工与任务node-d04) · [A5 执行环境与设备接入](../foundation/a5-execution-environments.md)

## 留待有明确需求时讨论

员工电脑如何提供、如何查看画面和接管输入，以及云工作电脑的分配、休眠与回收，届时按实际用途确定。产品中的「接管」指接过员工电脑的控制权，「由我接手」指由用户担任任务负责人。[产品 2.18](../../product/concepts/resources-and-versions.md#218-添加版本和状态的用词议题-4已定)
