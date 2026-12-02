# 工程骨架实施任务

实施从第 1 组开始。每完成一项，用列出的检查核对后再勾选，并将可复现的证据写入[验证记录](verification.md)。需求由[三份能力规范](specs)描述，验收编号在[验收标准](acceptance.md)中可查。

任务 1.2、2.2 和 3.3 使用[全量清单](../../../../docs/architecture/entrypoints/workbench-migration/index.md)中实际走到的登录、助手输入/回复和待办操作。验收证据可被[后续逐页迁移](../2026-12-02-migrate-workbench-interface/tasks.md)引用。骨架的八项验收范围沿用原计划。

## 1. 建立新包、独立平台和离线联调入口

本变更对应[整体计划 R01](../../../../docs/architecture/foundation/a7-refactor-plan/index.md)。后续团队准备复用本处的验收与运行证据。

- [x] 1.1 将实际用到的新职责包登记到 pnpm workspace，随首批包把新旧包、层间和领域间的导入限制接入 ESLint 及 CI。用允许和拒绝样例执行 `pnpm check:quality`，检查实际解析目标。[SK-01](acceptance.md#sk-01)
- [x] 1.2 用上游 Cordis 装配平台功能模块，按 [D1 前端迁移基准](../../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)将骨架所需的原工作台界面接到独立 React 入口。检查平台运行依赖和前端构建输入，在没有 DSH 和在线 Node 的平台环境从正常入口启动。停用再装配一个模块，验证其监听只触发一次。记下启动命令。[SK-01](acceptance.md#sk-01) · [SK-02](acceptance.md#sk-02)
- [x] 1.3 做通首次设密、登录、工作空间与通用团队初始化，以及已确认对话的业务库存取。用空库重启、已知历史、未登录和已撤销会话验证登录与历史读取。[SK-02](acceptance.md#sk-02)
- [x] 1.4 实现骨架所用的 Teloa 执行契约和 Node 协议，并在第一批交付使用同一协议的脚本模拟端。用独立测试身份验证配对、目标归属、持久登记及连续回执，覆盖临时回复、丢回执、乱序和重复。将离线命令及固定脚本接入 CI。[SK-03](acceptance.md#sk-03)

## 2. 从浏览器走通真实助手对话

- [x] 2.1 在 `packages/teloa/node-dsh-adapter/` 建立 `@teloa/node-dsh-adapter`，在默认 Compose 中接好平台与助手私有 Node 的启动和配对。由 Node 用该包接入固定的 DSH 基线和可用模型，记录版本。检查真实事件能转换为临时文字与已确认消息，助手容器也未获得平台主密钥、数据库或容器管理权限。[SK-01](acceptance.md#sk-01) · [SK-04](acceptance.md#sk-04)
- [x] 2.2 接通浏览器发送、共享订阅和平台历史补读。先用模拟 Node 验证同一请求重试返回原执行、同号异参被拒绝，以及流式输出、跨标签页共享、撤权后拒绝订阅、刷新和离线读回，再用真实助手完成同样的对话。保留消息号、执行号及网络记录。[SK-03](acceptance.md#sk-03) · [SK-04](acceptance.md#sk-04)

## 3. 把一次本人批准的后台操作接到 Temporal

- [x] 3.1 在默认 Compose 的 PostgreSQL 实例中分别配置业务与 Temporal 存储，接入真实 Temporal 服务与可信 Worker。将明确交办映射到原对话、任务、执行与逻辑 Workflow，外部操作经 Activity 或对应适配入口处理。随首份 Workflow 签入脱敏历史样本与 CI 重放测试，普通聊天保持直接执行。[SK-04](acceptance.md#sk-04) · [SK-07](acceptance.md#sk-07)
- [x] 3.2 提供仅供测试的一种登记工具及目标，配置为「已授权、每次确认」。目标独立记录操作编号、写请求、成功写入和查询次数。用模拟端各走一次批准、拒绝和撤销，确认能在平台外独立区分零次、一次及重复写入。[SK-05](acceptance.md#sk-05) · [SK-06](acceptance.md#sk-06)
- [x] 3.3 接通工作台本人审批、平台授权复核和执行前检查。平台以同一业务事务保存审批决定与待发通知。以过期、改参、同预览不同摘要、无效身份及重复决定验证拒绝或去重。核对超限内容走按执行授权的传输并绑定完整参数。使通知中断后，补发原决定。[SK-03](acceptance.md#sk-03) · [SK-05](acceptance.md#sk-05) · [SK-07](acceptance.md#sk-07)

## 4. 断线核对、整体验收与容量记录

- [x] 4.1 实现按原执行及操作编号核对外部效果，遇到不可判定结果保留原因。用模拟端分别在指令已登记和外部登记已写入后断连，对照目标端计数、平台状态及用户可见记录。[SK-03](acceptance.md#sk-03) · [SK-06](acceptance.md#sk-06)
- [x] 4.2 从干净的默认 Compose 用真实浏览器连续走完登录、助手对话、后台交办和本人批准。精确在目标写入后、结果回执前断开真实 Node，再认证、查询和补回唯一结果。按同一批关联编号留存浏览器、平台、Temporal、Node 和目标侧证据。[SK-04](acceptance.md#sk-04) · [SK-05](acceptance.md#sk-05) · [SK-06](acceptance.md#sk-06)
- [x] 4.3 在 4.2 的同一部署从空闲开始采样至后台操作结束，按组件记录整组峰值、环境数和模型计入口径。将原始采样、版本和运行条件交给另一位实施者可照做复测。[SK-08](acceptance.md#sk-08)
- [x] 4.4 对照八项验收逐项核实证据，登记实际命令、版本、通过项、偏差和未运行项。同步已交付部分的启动与复现说明，运行目标构建、契约/集成测试、质量检查与 OpenSpec 严格校验。只有离线或真实链路之一有证据时，保留另一项待验状态。[验收标准](acceptance.md)

## Workflow follow-up

2026-11-25，三个现行规范已同步，六项要求和十二个场景逐段核对一致。八项骨架验收见[归档核验](verification.md#归档核验--2026-11-25)，后续业务批次分别在活动变更里办理。[A7 骨架里程碑](../../../../docs/architecture/foundation/a7-skeleton-milestone.md)
