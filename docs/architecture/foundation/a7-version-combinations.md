# A7 发布版本组合与扩展兼容

[A7 总览](a7-release-and-upgrades.md) · [A1 执行引擎](a1-execution-engine.md) · [扩展隔离](a5-extension-isolation.md)

A7-D05–D06 于 2026-11-17 确认。本机两种启动方式的默认组件与数据库结构已有[实测清单](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/release-versions.md)。正式版开箱范围及扩展升级兼容仍按各自任务验收。[决策记录](../../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录)

## 对外一个产品版本（A7-D05）

每个 Teloa 产品版本提供一套经过验证的默认组合，记录工作台、平台后端及其上游 `cordis`、Teloa Node、节点内 DSH 及其配套 Cordis、启动工具和数据结构的精确版本。用户按产品版本选择默认组合。

产品、DSH 和数据结构可以各自编号；配套发布不要求它们的编号相同。同一个发布版本不随意替换程序或依赖内容，方便复现与排查；需要改变内容时发布新版本。

DSH 沿用 A1-D04：正式版优先，必要时允许经过验证的候选版，不自动追随最新版。具体版本与发行清单格式在对应变更确定，本轮不升级依赖。

## 节点接入兼容补充（NODE-D09）

仅升级 DSH 时，适配、补丁和运行依赖随新版 Node 交付。验收时固定已发布的平台与工作台产物，分别接入升级前后的 Node，验证约定行为。通过后可单独更新 Node，现有平台可持续运行，沿用原有发布产物。新组合另行登记，已发布制品保持可复现。[A1 升级验收](a1-platform-host.md#如何验收一次-dsh-升级)

节点接入以双方支持的 Teloa 协议版本与能力为准。若新版引擎暂时无法满足既有能力，应继续使用已验证的 Node，或明确提示并拒绝不支持的执行。启用需要改变 Teloa 公开契约的新能力时，按 OpenSpec 单独确认影响与兼容路径。[节点版本原则](a2-teloa-node/execution-and-data.md#版本与接入兼容node-d09)

## Temporal 组合补充

发布组合记录 Temporal 服务、SDK、Worker 和持久化及可见性库结构版本。按目标服务的升级顺序执行对应迁移，验证新 Worker 对在途历史的重放兼容。首批实现的 CI 规则见 [B3](../core/b3-execution/temporal-orchestration.md)。[Temporal 服务升级](https://docs.temporal.io/self-hosted-guide/upgrade-server)

具体版本与维护方式随发布组合验证。

## 扩展独立版本（A7-D06）

- 内置扩展随平台一起验证；用户安装的扩展和可选组件可以独立更新，声明各自兼容范围，不要求所有扩展跟随 Teloa 使用同一版本号。
- 平台升级前检查实际安装组合的兼容情况。出现冲突时明确提示，由用户选择更新扩展、停用或暂缓平台升级；不能静默删除用户扩展及数据。
- 版本兼容检查不取代 A1 的前后端能力验证或 A5 的归属、隔离和授权规则；安装成功不等于所有功能兼容。

具体兼容声明字段、检查入口和支持清单随功能补齐，不在本轮引入新的包管理器、市场服务或企业版版本体系。
