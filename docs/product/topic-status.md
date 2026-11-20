# 产品议题与确认状态

[产品设计目录](../product-concepts-and-boundaries.md) · [定稿摘要](../product-concepts-summary.md)

<a id="讨论顺序"></a>

## 产品议题及确认状态

编号沿用 2026-11-14 起的产品讨论。每一行指向当前结论或明确暂缓的范围。

| #   | 议题                         | 当前结论                                                                                                                                                                                                             |
| --- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 核心术语                     | 术语、版本和安装状态已定，审批与企业版各有单独议题。定稿术语按[同步约定](../product-concepts-and-boundaries.md#本文约定)用于外部文档和界面用词检查。                                                                 |
| 2   | 用户如何选入口和承办人       | 按用户要做的事定位入口，再选助手或员工。[使用决策图](user-workflows.md#3-使用决策图v01已定)                                                                                                                          |
| 3   | 重构交付与后续升级           | 本次重构从干净安装开始，完成时清除被替代的旧代码。维护升级路径从新架构的首个正式版起算。[重构边界](reconstruction.md#41-本次重构边界与新架构目标) · [A7](../architecture/foundation/a7-release-and-upgrades.md)      |
| 4   | 市场默认展示哪些类型         | 首页展示业务团队、员工、应用、技能，其余通过筛选查找。业务团队包可以包含或引用 12 类资源。[功能取舍](feature-scope.md) · [资源定义](../architecture/modules/c10-distribution/team-package-resources.md)              |
| 5   | 一键准备                     | 用户先看资源与依赖清单，再一次添加可自动准备的内容。账号、凭据和授权另行配置。[准备流程](reconstruction.md#43-议题-5准备流程要不要一键安装已定)                                                                      |
| 6   | 版本与社区版开箱             | 社区版可部署在本地或云端，使用部署内账号。首个团队为安全运营，其余三个推荐团队随后按产品进度加入。手机浏览器列入首批验收。两套部署之间的互通按企业版预留。[开箱与部署](community-edition.md)                         |
| 7   | SSH、硬件和语音的范围        | SSH 仅为未来模块子功能预留。网页语音输入有独立设计，语音通话与硬件配对暂缓。[产品取舍](feature-scope.md) · [D3](../architecture/entrypoints/d3-voice-and-devices.md)                                                 |
| 8   | 工程结构                     | 按职责分包、包内按业务领域组织。新代码遵循已定命名和工程原则，具体目录在实现中落实。[A6 工程规范](../architecture/foundation/a6-project-structure-and-ai-development.md)                                             |
| 9   | 多人、多工作空间与多租户     | 社区版单用户、单工作空间。企业版组织关系与权限模型留待明确需求。[A4](../architecture/foundation/a4-identity-and-tenancy.md) · [A8](../architecture/foundation/a8-edition-boundaries.md)                              |
| 10  | 工具授权与审批               | 五项原则已定。调用前核对主体、工具和目标，满足审批条件时按该次请求处理。[B2 授权与审批](../architecture/core/b2-authorization-and-approval.md)                                                                       |
| 11  | 参考产品与功能取舍           | 三款产品的对照和用户据此确认的取舍保留在[功能取舍与参考依据](feature-scope.md)。                                                                                                                                     |
| 12  | 员工电脑、硬件与语音怎样落地 | 网页录音的采集、转写和丢弃边界已定。员工专属电脑、语音通话及硬件配对等有明确需求时再讨论。[网页语音输入](community-edition.md#网页语音输入) · [D4 员工电脑](../architecture/entrypoints/d4-employee-environments.md) |
| 13  | 在对话里修改资源             | 工具和目标范围同时检查，禁止自我扩权。员工提交的业务修改经用户采用后生效。[对话内修改资源](user-workflows.md#34-在对话里改资源已定)                                                                                  |
| 14  | 产品复核                     | 任务验收与交接、资源归属、工作状态和五个补充术语均已确认。[十项规则](review/work-scenarios.md#72-十项规则及其正式结论) · [产品原则](principles.md)                                                                   |
| 15  | IM 渠道                      | 收发消息、群内互动和向 IM 发送简报等行为，等用户明确要求对接 IM 时再设计和开发。[D2 IM 渠道](../architecture/entrypoints/d2-im-channels.md)                                                                          |
