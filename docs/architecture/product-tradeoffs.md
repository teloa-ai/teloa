# 技术选型与产品取舍

[架构总览](../architecture-design.md) · [实施条件](implementation-conditions.md) · [历史基线](baseline-snapshot.md)

下表保留最初的 13 个问题，列出当前决定和仍需实测或按需讨论的部分。早期备选方案及讨论原貌可从 Git 基线 `0a30bec6` 查阅。

| 编号 | 问题                  | 当前决定与验证边界                                                                                                                                                                                                                         |
| ---- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | 云端首屏速度          | 平台托管 React 工作台，可按页面拆包，用实际构建测量首屏体积和可用时间。旧 DSH 插件的单文件限制属于历史基线。[D1 工作台](entrypoints/d1-workbench-architecture.md)                                                                          |
| 2    | 本地与云端统一登录    | 两种部署均使用部署内账号，支持多设备会话和在部署机器上重置。新架构从干净安装验证登录，清除旧令牌入口。[A4 登录](foundation/a4-login-and-sessions.md) · [A7 重构边界](foundation/a7-reconstruction-boundary.md)                             |
| 3    | 员工各自的电脑        | 已明确暂缓。是否需要专用环境、怎样分配和回收，等用户有明确需求时讨论。[D4 员工电脑](entrypoints/d4-employee-environments.md)                                                                                                               |
| 4    | 用户接管员工电脑      | 画面和输入控制随 D4 讨论。用户接手一项业务任务的归属与结项规则已经确定。[D4 员工电脑](entrypoints/d4-employee-environments.md) · [任务接手](../product/review/resources-and-ownership.md#第-9-条由我接手以后谁来做已定)                    |
| 5    | 网页关闭时的通知      | 待办保存在平台，用户下次打开工作台仍可查看。网页打开时可发浏览器通知。IM 对接需明确需求，邮件仍待定。手机浏览器是首批工作台入口。[B5 通知](core/b5-events/notifications-and-briefings.md) · [D1 手机入口](entrypoints/d1-web-workbench.md) |
| 6    | 跟踪在线资料          | 首批跟踪用户登记的本地 Markdown。飞书文档等在线来源有明确需求时再接入。[C11 资料来源](modules/c11-knowledge-memory-and-deliverables.md#首批资料来源c11-d01)                                                                                |
| 7    | 编辑冲突如何处理      | 保留未保存修改，展示差异，AI 可拟合并稿，由用户处理冲突。各文件格式实际支持的比较和合并能力在实施时验证。[B1 并发编辑](core/b1-concurrent-editing.md)                                                                                      |
| 8    | 社区版与多租户        | 社区版一个部署一个用户、一个工作空间。企业版组织、成员、多工作空间与多租户待企业版另行设计。[A4 身份与归属](foundation/a4-identity-and-tenancy.md)                                                                                         |
| 9    | Windows 上的本地部署  | 首选验证 Docker Desktop 的 WSL2 后端。实际支持按验收过的组合确认。[A2 部署拓扑](foundation/a2-deployment-topology.md)                                                                                                                      |
| 10   | 默认 DSH 组合如何升级 | 固定 DSH 基线，通过适配层核对补丁、公开接口和扩展。新组合通过回归后再发布。历史补丁数量按对应基线及统计口径阅读。[A1 引擎](foundation/a1-execution-engine.md) · [A7 版本组合](foundation/a7-version-combinations.md)                       |
| 11   | 跨设备选择项目工作区  | 工作区目录由实际 Node 提供。终端和文件浏览跟随选中的电脑或容器，Compose 也可接入个人电脑。目标离线时保留原绑定，跨环境传输需明确授权。[A5 执行环境](foundation/a5-execution-environments.md)                                               |
| 12   | 跨设备 HTTP 访问      | 默认仅本机访问，显式开放后可用 HTTP，仍需登录。推荐 HTTPS，网页麦克风等受限能力单独提示。登录专项按开发者明确指示实施。[A2 部署拓扑](foundation/a2-deployment-topology.md) · [A5 网页防护](foundation/a5-web-security.md)                  |
| 13   | 离线期间的计划与简报  | 采集端或平台停机时按来源历史补数，恢复后核对当前条件，错过的工作按既定规则合并或跳过。全天接收需要能访问来源的常在线接收端。[B5 调度恢复](core/b5-events/schedule-recovery.md) · [补数据与补动作](core/b5-events/data-backfill.md)         |
