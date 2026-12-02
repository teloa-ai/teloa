# 在「需要你」审阅员工对本地台账的更正

原工作台的 `BusinessChangeSetPreview`、`BusinessWorkResults` 和抽屉样式取自 `61192a3b`。比较使用相同的两条虚构记录、原值和员工建议。原组件运行在独立夹具，新版从真实 Firefox 登录后的「需要你」打开。桌面视口 1280 × 850，抽屉宽 520；窄屏视口 390 × 850，抽屉占满宽度。[原版桌面](skeleton-screens/original-record-changes-desktop.png) · [新版桌面](skeleton-screens/current-record-changes-desktop.png) · [原版窄屏](skeleton-screens/original-record-changes-narrow.png) · [新版窄屏](skeleton-screens/current-record-changes-narrow.png)

抽屉保留「原记录」「准备的修改」两组字段的阅读顺序。新版补上建议标题、任务入口和原记录的固定版本链接，状态显示本人可以执行的「采用」或「拒绝」。同一份建议也能从团队台账的「已处理历史」和关联任务查到。[新版组件](../../../../../packages/teloa/workbench/src/client/business/BusinessChangeSetPreview.tsx) · [操作说明](../../../../../docs/teams/record-views-and-evidence.md)

在「需要你」点击待办正文打开审阅，再点「采用这份修改」。平台已写入时让浏览器收到 503，刷新后页面会回到这份建议。点「重试原操作」发出同一请求号、版本和摘要，随后显示「已采用」。从台账的历史再打开，两条记录分别只增加一版。此前该详情在页面刷新后会落回首页；浏览器回归覆盖了带参数的入口、业务页入口和回执恢复。[浏览器验收](../../../../../tests/community/employee-change-review.test.mjs) · [业务事实及整组过期](../../2026-12-02-integrate-community-backend/verification/business-record-changes.md)

冻结版本 `15562a6a` 的完整回归中，数据库已记为「已采用」，刷新后的页面先读到了这个状态，测试却把它当成第二次提交已返回。用例现等待原决定地址的 POST 响应并核对恢复按钮消失，再比对两次请求的编号、摘要和版本。修订后的 Firefox 用例 1/1 通过，用时 24 秒。
