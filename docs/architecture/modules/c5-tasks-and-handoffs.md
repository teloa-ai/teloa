# C5 任务、验收和交接

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[B2](../core/b2-authorization-and-approval.md)、[B3](../core/b3-execution-runtime.md)、[B8](../core/b8-prompts-and-evaluation.md)。

## 范围

任务的来源、状态、验收方式、转交、交接和回流、由我接手；验收时「存成技能」「存成任务模板」「设成持续计划」

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.6、5.3、7.6 第 1、2、4、9 条。

## 已定前置边界

[B3](../core/b3-execution-runtime.md) 已确认任务、多次执行与会话分工、平台业务状态及暂停恢复原则；沿用产品的八种任务状态、三种验收方式和验收责任。Temporal 或 DSH 执行结束不等于业务验收通过；本议题继续设计交接和验收标准表达，不重复确认运行时选型。

自动核验只检查能查证的条件，例如来源版本或写回回执。线上任务按用户选定的方式验收。开发者评估 AI 研判质量的办法见 [B8 核验与质量判断](../core/b8-evaluation/evidence-and-acceptance.md)。

## 待讨论问题

验收标准如何表达成可检查的条件？交接时带过去哪些数据？
