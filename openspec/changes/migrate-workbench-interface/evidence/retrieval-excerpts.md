# 从关键词命中打开原资料片段

在团队或员工资料目录里搜索，点标题可读整份资料，点下面的命中片段可在右栏查看当时的标题、版本、行号和原文。关闭右栏回到原搜索位置。只命中标题时，标题仍可打开全文。[原入口和验收项](../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03)

## 版本与权限

列表先用当前团队采用关系、检索开关和员工读权限筛选版本，再查关键词。摘要来自命中所在的段落。地址记录资料号、固定版本、该版本的 SHA-256 和片段的起止位置。位置按 Unicode 码点计算，结束位置不包含在片段内。搜索词和正文留在页面内。

打开、刷新或重读片段时，平台重新核验权限并校对所存正文的摘要。团队跟随新版时，只要旧版仍在其可读范围，原地址可以读回旧版。团队改为只采用另一版，原地址返回 404。团队关闭该资料的检索后，命中地址返回 404，单独授予的全文阅读权限仍然有效。[资料范围与关键词查询](../../../../packages/teloa/platform/src/domains/materials/retrieval.ts) · [片段读取接口](../../../../packages/teloa/platform/src/domains/materials/index.ts)

## 界面对照

原版截图取自 `61192a3b` 的 `RetrievalCitationContent`，用独立界面夹具提供一次已完成的检索回执。新版截图取自 Firefox 正式工作台的员工视角，两边使用同一份虚构的固定版本及片段。新版保留了标题、版本、来源说明、行号和原文样式；右栏标题区提供关闭，资料标题通向全文。[原版桌面](skeleton-screens/original-retrieval-excerpt-desktop.png) · [新版桌面](skeleton-screens/current-retrieval-excerpt-desktop.png) · [原版窄屏](skeleton-screens/original-retrieval-excerpt-narrow.png) · [新版窄屏](skeleton-screens/current-retrieval-excerpt-narrow.png)

## 实测

两份同名资料的正文都含关键词，另有一份仅标题命中，第四份未授权。员工收到三个结果。用键盘打开第二份资料、用鼠标在列表复核期间再次打开，读到的都是第 1 版第 154–178 行。原文含换行和表情，命中词跨过索引的分段边界。

关闭资料检索、撤销员工读权、改为只采用第 2 版，已打开的片段会收起，旧链接重新打开只能看到读取失败。同名的另一个文档混入片段响应时，界面也收起全部标题和正文。访客读取返回 401。[PostgreSQL 与 Firefox 用例](../../../../tests/community/material-search-excerpts.test.mjs) · [同名资料与任务固定版本](../../../../tests/community/employee-material-browser.test.mjs)

本轮运行资料检索、员工资料目录、任务固定版本、员工对话、报告预览和键盘操作等 10 个社区测试文件，16 项通过。L03 源码清册、工作台构建与类型检查均通过。

用 `TELOA_UI_EVIDENCE` 指定目录，运行前一个用例可重取新界面的两个视口和原位置。员工资料的批量准备另验。从对话回复打开工具引用见[原回复的来源](dialogue-material-sources.md)。

## 列表重新核对权限时保留已选片段

2026-11-29，独立 Ubuntu 在 `58982188` 的整轮回归中，从员工资料搜索结果按 Enter 后等待读取原文超时。该提交单独重跑通过。随后将真实目录的复核响应留到按键之后再交付，复现了焦点丢失。按键前已聚焦的链接被移除，浏览器的当前焦点不再含原片段地址。

工作台现在只为刚获得焦点或按下鼠标的片段保留目标地址。复核期间移除标题和正文，对屏幕阅读器隐藏尚未核实的结果数量。打开时仍按团队、员工、版次、摘要和片段范围重新读取。验证过程中曾暴露复核中的表格；员工资料的屏幕阅读器断言检出了这一点，现已恢复原有隐藏规则。

在 macOS 和独立 Ubuntu 上串行执行以下用例，各 2/2 通过，分别耗时 29 秒和 25 秒。两种输入方式均能打开原版次，撤销检索资格或员工授权后，打开的片段也会清空。[浏览器键盘和鼠标操作](../../../../tests/community/material-search-excerpts.test.mjs) · [撤权与屏幕阅读器](../../../../tests/community/employee-material-browser.test.mjs)

```sh
node --test --test-concurrency=1 tests/community/material-search-excerpts.test.mjs tests/community/employee-material-browser.test.mjs
```
