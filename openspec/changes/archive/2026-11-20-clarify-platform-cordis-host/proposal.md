# Proposal

## Why

A1 已把 DSH Agent 放在 Teloa Node。A6、A8 仍将 Cordis 写成可选的模块组织方式，C9 又将 DSH 的加载方式用于所有平台扩展。开发者据此可能让平台随引擎升级一起改动。

## What Changes

- 确认平台后端统一通过上游 Cordis 装配功能模块，明确模块怎样提供服务、声明依赖和释放资源。
- 区分平台宿主与 Node 的引擎宿主，在架构图和扩展文档中标出运行位置。
- 明确如何用同一份平台发行产物验收 Node 的 DSH 升级，以及何时另行讨论 Teloa 协议演进。

## Capabilities

### New Capabilities

本次交付为架构设计，使用 `skip_specs: true`。

### Modified Capabilities

沿用已定的 Teloa 执行接口、Node 协议和工作台接口。

## Impact

涉及 A1、A2、A5、A6、A7、A8、C9、架构图与既有工程结构决议。本轮只整理文档。平台模块开发、版本锁定和真实升级测试随相应实施变更进行。
