# A7 首次交付与验收

[A7 总览](a7-release-and-upgrades.md) · [重构边界](a7-reconstruction-boundary.md) · [A2 标准部署](a2-deployment-topology.md)

A7-D04 于 2026-11-17 确认。[首个安全运营闭环](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification.md#r05-首个可用里程碑复核--2026-11-22)和[三种安装的首次办理](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/release-first-use.md)已分别验收。确认来源见[决策记录](../../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录)。

## 已定方向

- 开工前分别列明首个可用里程碑和正式版的必交项、顺延项及验收场景。正式社区版按产品开箱承诺确认清单，完成约定功能、工程规范与旧路径清理。
- 骨架先从干净的 Compose 组合验收。交付本机 pnpm 入口时，另验宿主平台和助手 Node 的启动、团队容器及登录与核心流程，分别记录两种方式支持的系统和版本。
- 只承诺实际验证过的平台与部署组合；沿用 A2 的平台目标，目标清单不等于已经通过验收。
- 验收以新产品与架构设计为依据，旧分支提交数、历史测试通过或网页能打开不能证明重构完成。旧实现及其接线的清理范围见独立专题。

## 首个可用里程碑

各模块何时到位，以及这五项场景如何与工作台一起验，见[后端分批计划](a7-refactor-plan/index.md)。

先通过[骨架里程碑（工程验收）](a7-skeleton-milestone.md)，验证真实运行链路与默认部署内存，再验收以下业务场景。

从告警回查到分诊、调查单、报告验收和看板的步骤，见[安全运营闭环时序图](../../teams/security-operations/workflow.md)。
安全运营闭环是首个可用里程碑。首个团队使用获授权的只读服务账号接入能回查历史的告警源，核对稳定编号、可回查范围和来源状态。只推送一次且事后无法查询的来源不作为首发要求。[B5 补数据与补动作](../core/b5-events/data-backfill.md)

新架构制作一份正式的安全运营团队包。市场添加、示例团队和里程碑验收使用同一标识、版本和内容摘要。分诊、调查单、补证和看板由包里的计划、模板、动作与视图定义。平台按 B5、C7、C8、B2 的通用规则支持这些配置。[团队分诊与调查单](../../teams/security-operations/triage.md) · [补证与看板](../../teams/security-operations/evidence-and-dashboard.md)

1. 在没有市场缓存的干净部署上，首次启动前断开外网，然后登录。用随发行提供且经摘要校验的包打开示例记录和看板，再从同一包添加正式团队。核对正式团队没有示例记录，未绑定的真实来源显示待配置。随后在相应服务可达时配置模型、配对 Teloa Node 并绑定团队来源。[C10 离线添加](../modules/c10-distribution/official-catalog.md#安全运营团队首次离线添加)
2. 在来源保留期内中断采集，期间让告警产生并更新。恢复后核对版本，重复回查同一告警仍只有一条记录。覆盖生效前、生效后及时间未知三种情况，看板区分缺数据和确有零条告警。另用可控记录模拟持续计划运行后首次接入来源乙，核对接入前已达条件的历史只入库、可选补办，接入后新达到条件的才按规则派活。已有来源的进度保持连续。[迟到告警](../../teams/security-operations/triage.md#迟到告警)
3. 计划暂停时从网页交办，启用后再测试网页与计划同时首次派活。两个入口只产生一个任务，分析员和模板相同，两种到达顺序都由用户本人验收。核对来源重新开启时，上一轮仍在调查与已验收的结果各是什么，以及用户明确重查时与原调查的关联。[团队调查规则](../../teams/security-operations/triage.md#网页交办与自动分诊)
4. 工单未配置时仍能完成研判。配置后由用户本人批准一次建单，在目标系统已建单、回执未到时断开 Node，网页仍可读已同步历史。重连后按原关联编号在原目标查回唯一一张单。结果未能核实时保留「待核对」。[调查单与应用绑定](../../teams/security-operations/triage.md#创建和核对调查单)
5. 用一条源端仍未关闭、初判已验收且还缺证据的高危告警，核对三项计数以及告警、报告与固定证据的下钻。分别验证部分补齐、全部补齐并验收、用户记录原因结束追补，原报告和外部告警状态各自可查。[补证与看板](../../teams/security-operations/evidence-and-dashboard.md) · [C8 记录与证据](../modules/c8-business-data/record-storage.md)

正式社区版另按[产品开箱约定](../../product-concepts-and-boundaries.md)核对对话、语音输入等默认能力。IM 对接仅在用户明确需要时纳入相应交付和验收，见 [D2](../entrypoints/d2-im-channels.md)。里程碑通过只表示上述闭环可用。验收只覆盖实际验证的组合，延期与按需实施项统一见[实施条件](../implementation-conditions.md)。
