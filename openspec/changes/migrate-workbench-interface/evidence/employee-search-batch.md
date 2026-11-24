# 从资料阅读器批量加入员工检索

本人在资料阅读器右侧打开「员工资料操作」，按团队和员工选择一组已有阅读授权的资料，点击「全部加入检索」。平台逐项核对员工、团队实际采用的版本和当前登记。加入后，团队内其他有权阅读同一份资料的员工也能搜到它。员工自己的预览页只提供读取入口。[基准组件](../../../../packages/client/ui-workbench/src/client/EmployeeMaterialActions.tsx) · [迁入组件](../../../../packages/teloa/workbench/src/client/library/retrieval/) · [B4 关键词检索](../../../../docs/architecture/core/b4-context/knowledge-retrieval.md)

## 2026-11-24 验收

- 两个正式团队各有一名同名员工。本人在甲组登记一份资料后，可用关键词查到对应版本。乙组的登记、员工阅读授权及原资料版本保持原值。同一项并发提交两次只增加一次登记修订。撤回登记、撤去阅读权或团队已改用新版后，旧请求不能重新启用原登记。[平台用例](../../../../tests/community/material-search-enrollment.test.mjs)
- 浏览器遇到员工清单读取失败时能重试。平台已保存而回执丢失时，刷新后找回原批次，点「核对原操作结果」读回当前状态。实测只提交一次登记。另起一批后点取消，在途的一项取得回执，剩余项显示「已取消，未发送」。撤去阅读权后收起相应资料标题；选中员工失去资格时，由本人重新选择。浏览器恢复记录只保存标识、版本和进度。[Firefox 用例](../../../../tests/community/material-search-batch-browser.test.mjs) · [实际操作结果](skeleton-screens/current-employee-search-batch.png)
- 以 `61192a3b` 的三条合成资料渲染相同结果，桌面和 390 像素宽窗口均保留原标题、摘要、逐项顺序及状态样式。组件宽 340 像素。取消提示改为说明关键词登记和现有阅读授权，换行使高度由 316 增至 335 像素。[桌面原版](skeleton-screens/original-employee-retrieval-desktop.png) · [桌面迁入](skeleton-screens/current-employee-retrieval-desktop.png) · [窄屏原版](skeleton-screens/original-employee-retrieval-narrow.png) · [窄屏迁入](skeleton-screens/current-employee-retrieval-narrow.png)
