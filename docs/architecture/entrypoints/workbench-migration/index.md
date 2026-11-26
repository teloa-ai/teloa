# 原工作台逐页迁移清单

[前端迁移基准](../d1-workbench-architecture.md#前端迁移基准) · [OpenSpec 实施任务](../../../../openspec/changes/migrate-workbench-interface/tasks.md)

从原 DSH 插槽定位新版入口，可查[外壳与设置、对话和业务卡的逐项记录](host-registrations/index.md)。

从当前工作区已确认的 `61192a3b` 快照取原页面。旧导航有七个一级入口，产品已决定将「员工」与「业务」合为「团队」。名册、员工详情和业务页都迁移。新工作台仍从原有页面组件、CSS、图标、字体、文案及其实际使用的 DSH 组件起步。[六个一级入口](../../../product/user-workflows.md#33-导航)

## 从原入口找到验收行

下表覆盖 [WorkbenchFrame](../../../../packages/client/ui-workbench/src/client/WorkbenchFrame.tsx) 装配的视图。原视图键可在 [导航状态](../../../../packages/client/ui-workbench/src/client/workbench-navigation-state.ts) 交叉核对。每个分册列出组件、用户操作、需要的平台接口和可观察结果。

| 原视图或独立入口                                               | 新工作台位置                               | 逐页清单                                                      |
| -------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------- |
| `home` · `attention` · `tasks` · `plans`                       | 工作台的总览、需要你、任务、持续计划       | [首页、待办和任务](work.md)                                   |
| `messages`，含 `directory`、`native`、`groups`。跨页小窗、右栏 | 对话、协作群和从当前页面打开的面板         | [对话与执行环境](conversations.md)                            |
| `projects`。`spaces` 内的项目详情                              | 项目及团队内的同一项目                     | [项目、团队和员工](teams-and-projects.md)                     |
| `team` · `spaces`                                              | 团队目录、按员工列、团队中的工作与业务数据 | [团队与员工](teams-and-projects.md) · [业务页面](business.md) |
| `resources`                                                    | 资料库、阅读器、引用和成果                 | [资料与成果](library.md)                                      |
| `market`，含 `catalog`、`installations`、`industry-resources`  | 市场、已添加、团队资源及适用的扩展管理入口 | [市场与准备清单](market.md)                                   |
| `settings`、按条件装配的原生面板、`./guest` 独立导出           | 设置、登录前界面及可用的官方入口           | [设置与条件入口](settings.md)                                 |

程序里的 `capabilities` 是旧导航状态的兼容值，对应市场「已添加」。业务内的 `overview / projects / data / work / analysis / execution / dashboards / employees / groups` 都有去向。业务页内用户能实际打开的看板和记录列表由包定义，按同一渲染行为验收，不为每个安装实例登记独立页面。

## 怎么使用每一行

- 行内短文件名相对于 [Teloa 原前端源码](../../../../packages/client/ui-workbench/src/client)。同名样式、主题、品牌、翻译、键盘和窄屏行为，以及经 import、插槽或服务间接装配的组件都随对应页面迁移。公共组件从 [ui-kit](../../../../packages/client/ui-kit) 迁入。各页「DSH」列指向[固定版本源码索引](dsh-sources.md)。「壳」表示该页用平台承接的公共壳，业务内容由 Teloa 自身绘制。
- 「平台接口」写出谁用什么输入、读取什么、提交后看什么结果。[D1 已定的 HTTP、订阅及终端协议](../d1-workbench-architecture.md#浏览器接口)照原契约使用。其余名称是所需的业务操作。可按[平台接口及失败反馈](platform-interfaces.md)找到对应模块。实施该页时先确定公开的请求、响应、错误和授权契约，再接组件。页面只访问平台，Node 本地操作由平台转交选中的 Node。
- 每行用同一组虚构数据从相同入口在基准和新页面各走一遍。保留桌面与窄屏截图，以及操作前后对象、版本、请求回执或明确失败的证据。桌面核对排版、按钮位置、内容顺序、抽屉、焦点及返回位置，窄屏核对层级与草稿。动态时间和测试标识可以固定。视觉相似还要核对实际动作。后端成功也要核对页面反馈。初始、空、加载、失败、重试与成功按页面实际支持的状态取样。
- 已定行为差异在对应验收行标出。已有组件当前被停用、仅特定宿主提供，或功能已暂缓时，要登记源码和可达条件。未获准上线的入口不能用作已交付功能。迁移前后的文件、版本、补丁与测试对应表在实施时与该页证据一起留存。
- [骨架](../../../../openspec/changes/archive/2026-11-25-establish-execution-skeleton/acceptance.md)先验登录、原助手对话、本人批准和断线核对。[首个可用里程碑](../../foundation/a7-first-delivery.md)再验安全运营闭环。其余页面按相应功能实施。[手机五项工作与无障碍](../d1-web-workbench.md#首批无障碍验收d1-d03)随相应页面实际操作验收。功能次序由[实施条件](../../implementation-conditions.md)确定。

团队包能携带什么、谁实际保存配置和记录，以及如何用不同团队验收，见[页面与团队包的职责](package-ownership.md)。
