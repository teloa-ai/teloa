# B04 业务任务进度与对象相关任务

团队的「业务数据」展示整队任务。进入一条记录后，「对象相关任务」只读取这条记录的各轮办理情况。工作台从 `61192a3b` 的 `BusinessTaskListView` 和同名样式迁入卡片、列表、状态列、刷新和两个跳转入口。负责人和结果来自平台任务目录，已完成的任务按报告号与版本打开定稿。[迁入的组件](../../../../../packages/teloa/workbench/src/client/business/BusinessTaskList.tsx) · [按团队和记录查询](../../../../../packages/teloa/platform/src/domains/work-directory/index.ts)

| Firefox 视口   | 原组件                                                                   | 工作台                                                                    |
| -------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 桌面 1280 像素 | [原团队任务卡](skeleton-screens/original-business-task-list-desktop.png) | [当前团队任务卡](skeleton-screens/current-business-task-list-desktop.png) |
| 窄屏 390 像素  | [原团队任务卡](skeleton-screens/original-business-task-list-narrow.png)  | [当前团队任务卡](skeleton-screens/current-business-task-list-narrow.png)  |

截图采用简体中文和浅色主题。原组件用当前浏览器测试中同一份合成任务、负责人、定稿和时间渲染。桌面两张卡宽 992 像素，高 216 与 217 像素；窄屏同为 350 像素宽，高 317 与 318 像素。首次比对发现窄屏按钮被外层样式压到 39 像素，修正后实际可点区域至少有 44 像素。

- 本人接手并验收第 1 版报告，页上显示本人、任务状态、执行进度和确切的定稿。窄屏键盘打开后核对了原报告号、版本和正文，关闭后可回原记录。
- 从任务卡打开派发时的记录，刷新后仍能办理原任务。为同一条记录明确发起 20 次复查，目录分两页读取全部 21 项。向其他筛选范围提交同一续页游标会被拒绝。
- 另一团队读取同一记录号时结果为空。切到员工预览后，其获准记录仍可见，浏览器没有发出本人任务目录请求。

运行独立工作台的类型检查、B04 源码清点，以及业务任务清单、任务目录、调查派发、报告和补证共 5 项，全部通过。增补窄屏尺寸后独立复测通过。固定版本与记录错配的回归另见 [B04 逐页记录](page-acceptance/teams-and-business.md#业务)。[Firefox 和平台回执](../../../../../tests/community/business-task-directory.test.mjs)
