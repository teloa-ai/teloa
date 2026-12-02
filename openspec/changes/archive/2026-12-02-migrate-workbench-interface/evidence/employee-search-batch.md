# 从资料阅读器批量加入员工检索

本人在资料阅读器右侧打开「员工资料操作」，按团队和员工选择一组已有阅读授权的资料，点击「全部加入检索」。平台逐项核对员工、团队实际采用的版本和当前登记。加入后，团队内其他有权阅读同一份资料的员工也能搜到它。员工自己的预览页只提供读取入口。基准组件 `61192a3b:packages/client/ui-workbench/src/client/EmployeeMaterialActions.tsx` · [迁入组件](../../../../../packages/teloa/workbench/src/client/library/retrieval/) · [B4 关键词检索](../../../../../docs/architecture/core/b4-context/knowledge-retrieval.md)

## 2026-11-24 验收

- 两个正式团队各有一名同名员工。本人在甲组登记一份资料后，可用关键词查到对应版本。乙组的登记、员工阅读授权及原资料版本保持原值。同一项并发提交两次只增加一次登记修订。撤回登记、撤去阅读权或团队已改用新版后，旧请求不能重新启用原登记。[平台用例](../../../../../tests/community/material-search-enrollment.test.mjs)
- 浏览器遇到员工清单读取失败时能重试。平台已保存而回执丢失时，刷新后找回原批次，点「核对原操作结果」读回当前状态。实测只提交一次登记。另起一批后点取消，在途的一项取得回执，剩余项显示「已取消，未发送」。撤去阅读权后收起相应资料标题；选中员工失去资格时，由本人重新选择。浏览器恢复记录只保存标识、版本和进度。[Firefox 用例](../../../../../tests/community/material-search-batch-browser.test.mjs) · [实际操作结果](skeleton-screens/current-employee-search-batch.png)
- 以 `61192a3b` 的三条合成资料渲染相同结果，桌面和 390 像素宽窗口均保留原标题、摘要、逐项顺序及状态样式。组件宽 340 像素。取消提示改为说明关键词登记和现有阅读授权，换行使高度由 316 增至 335 像素。[桌面原版](skeleton-screens/original-employee-retrieval-desktop.png) · [桌面迁入](skeleton-screens/current-employee-retrieval-desktop.png) · [窄屏原版](skeleton-screens/original-employee-retrieval-narrow.png) · [窄屏迁入](skeleton-screens/current-employee-retrieval-narrow.png)

## 2026-11-25 名单重试期间重新打开菜单

独立检出 `743f665e` 的社区回归中，员工下拉框未出现。单独重跑原用例通过。把成功的名单响应暂时扣住，在点「重试」后重新打开菜单，再交付响应，修正前稳定复现菜单消失。修正后菜单保留，用户可选另一团队的同名员工。选择前实际登记请求数为零，之后仍可按原回执恢复或取消批次。[浏览器操作顺序](../../../../../tests/community/material-search-batch-browser.test.mjs)

同次运行 `node --test --test-concurrency=1 tests/community/material-search-{batch-browser,enrollment,excerpts}.test.mjs`，三项全部通过，耗时 32 秒，覆盖浏览器重试、员工阅读授权和原文定位。

## 撤销剩余登记后的权限刷新

独立检出 `7df07775` 中，测试先看到一条新登记，再读取已取消行数时得到少于两条。原文件单独复跑通过。随后在两次读取之间暂缓一次真实的名册查询，页面在核对读权时正确显示零行，原断言再次失败。

现在用同一帧中有权显示的完整列表核对已登记、新增和已取消的数量。再从平台读取团队实际加入检索的资料，新增的一份必须等于浏览器发出请求的那一份。串行联验资料批量操作、关键词索引和关联记录 5/5 通过；另与员工授权、本地业务记录联验 8/8 通过。[可重复的刷新与取消](../../../../../tests/community/material-search-batch-browser.test.mjs)

## 2026-11-30 · 核对原结果入口的回归超时

macOS 候选 `5918b117` 的整轮第 232 项在第一次登记写入的回复被中断后，等待「核对原操作结果」按钮超时。同一构建单独复跑 1/1 通过，确认在途写入已生效，刷新后核对原结果，写入仍只有一次。另在临时测试副本记录名单读取和登记请求的结果，与查看检索摘录并行复跑 2/2 通过。原超时仍待复现。[原浏览器用例](../../../../../tests/community/material-search-batch-browser.test.mjs)

### 名单暂时读不到时等待原在途回执

另在 Firefox 等平台接受第一笔登记后，扣住浏览器响应，并让员工名单读取得到 503。恢复同一名单后，旧工作台把仍在等待的请求显示为可核对，回归断言失败。修复后名单不可读时隐藏结果并停止尚未发送的登记，恢复同一员工后仍等待原请求。实际丢失回执后，才能核对原结果。名单不再包含该员工时，原结果仍保持隐藏。

重建工作台后，用 `node --test --test-concurrency=1` 串行运行 `material-search-batch-browser`、`material-search-enrollment`、`material-library` 和 `material-search-excerpts`。macOS 7/7 通过，用时 75.5 秒。独立 Ubuntu 以相同源码重建，7/7 通过，用时 61.0 秒。两端均只有一次首笔登记，并用只读查询取回结果。此场景独立于 `5918b117` 的整轮超时，原超时当次没有记录在途期间的名单状态。[浏览器用例](../../../../../tests/community/material-search-batch-browser.test.mjs)

### 后台重读与本人重试的顺序

2026-11-30，独立 Ubuntu 候选 `7ca3ab0e` 的整轮第 232 项在点击「重试」时超时。日志记录按钮先被找到，之后点击被页面拦住，按钮已从 DOM 移除。首次登记成功也会发出变更通知，旧测试在本人点击前就允许后台读取恢复，页面可能提前收起错误提示。

现在让一次后台读取先取得真实名单，暂扣成功响应。本人在原菜单点「重试」并发出新的名单读取请求后，再放行结果。测试随后仍核对原在途状态、遗失回执后的只读查询及首笔登记只有一次。本次只调整测试的响应顺序。按上一节同样的四份测试复验，macOS 和独立 Ubuntu arm64 均通过 7/7，分别用时约 85 秒和 83 秒。[刷新与重试的回归](../../../../../tests/community/material-search-batch-browser.test.mjs)

### 在窄屏核对原批次

2026-11-30，在 `dedaed76` 的 Firefox 工作台用两支有同名员工的合成团队复验。平台已确认一次登记，浏览器遗失回执。刷新后从原资料读到恢复的批次，切到 390 像素宽时，阅读器仍有「员工资料操作」，整个批次面板却随资料目录隐藏，原结果无法核对。

桌面仍在目录中显示原面板，窄屏把同一份登记结果放在阅读器上方，长结果单独滚动。本人在窄屏按下「核对原操作结果」，切换到桌面布局后松手，屏幕显示原登记已存在。切回窄屏仍可读取同一结果和原资料。核对只读取平台状态，第一次登记的写入总数为一。测试继续验证取消剩余项目、同名员工的团队隔离和撤销阅读授权后的显示。[浏览器与平台回归](../../../../../tests/community/material-search-batch-browser.test.mjs)

macOS 和独立 Ubuntu arm64 重建工作台并完成类型检查，699 个产物的路径和摘要一致。两端串行运行资料库、批量登记、登记接口和检索摘录，各通过 7/7，零跳过，分别用时约 178 秒和 138 秒。macOS 另外重跑批量登记并保存实际窄屏画面，通过 1/1。[390 × 844 的资料阅读器和原批次](skeleton-screens/current-employee-search-batch-mobile.png)
