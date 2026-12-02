# 用系统应用打开文件或目录

旧工作台在会话标题栏、文件树、文档预览、无法预览的文件、成果文件和成果复核六处使用 DSH 的系统应用入口。远程浏览器隐藏这些入口。独立工作台已迁入固定版的主按钮、应用菜单、文件位置操作和失败提示。[原工作台的注册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/settings-and-shell.md) · [已确认的部署边界](../design.md#文件与目录的系统应用入口)

## 菜单对照

两份组件均在 Firefox 中显示同样的两种虚构应用。用键盘展开菜单后，检查默认应用的标记、应用的顺序和最后一项「显示文件位置」。桌面与窄屏的菜单都为 161 × 104 像素，两组迁前、迁后 PNG 均逐字节相同。[固定版 DSH 源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-open-in-app/src/client) · [迁入的组件](../../../../../packages/teloa/workbench/src/client/files/open-in-app/OpenTargetButton.tsx)

| 浏览器宽度 | 原版                                                      | 独立工作台组件                                           |
| ---------- | --------------------------------------------------------- | -------------------------------------------------------- |
| 1366 像素  | [原菜单](skeleton-screens/original-desktop-open-1366.png) | [迁入后](skeleton-screens/current-desktop-open-1366.png) |
| 390 像素   | [原菜单](skeleton-screens/original-desktop-open-390.png)  | [迁入后](skeleton-screens/current-desktop-open-390.png)  |

## 操作

2026-11-26，分别选用默认应用、指定另一应用和显示文件位置，检查得到的目标和操作。请求办理期间重复点击只调用一次。宿主返回失败时，按钮显示本地化提示。切到另一个文件后才返回的失败停留在原目标。文件没有关联应用时显示文件位置，目录没有可用应用时隐藏按钮。应用列表不可读时，菜单保留禁用的提示项。

两种视口的浏览器都没有发出网络请求。试验中的应用图标含外部地址，页面使用内置图标。操作由合成目标接收，实际打开系统程序另行验收。与本机设置入口联跑 2/2 通过，耗时 12.8 秒。[浏览器操作](../../../../../tests/community/desktop-open-control.test.mjs)

## 正式页面联验

2026-12-02，工作台接入已配对 Node 的回环证明。Firefox 在桌面与 390 像素窄屏打开所选环境的目录、预览原文件并请求显示文件位置。模拟回环不可达的远程浏览器仍可预览和下载。另验了签名篡改、浏览器源和登录会话不匹配、容器环境、Node 离线与单次许可重复提交。自动化以合成文件记录操作系统打开调用。系统应用实际弹窗及各系统默认关联待实机抽查。[正式工作台测试](../../../../../tests/community/desktop-open-workbench.test.mjs)
