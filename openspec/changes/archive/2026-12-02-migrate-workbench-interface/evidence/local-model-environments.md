# S03 所选 Node 的本地模型

从「设置 → 本地模型」或原深链 `#settings?section=teloa-local-models` 进入。可选择助手或团队的执行环境，保存该环境的 Ollama 地址，查看其已安装模型、实际加载状态和已分配的上下文。切回离线环境仍可核对或修改地址。[操作说明](../../../../../docs/teams/auxiliary-models.md) · [协议边界](../../../../../docs/architecture/core/b6-models/primary-model.md#本地模型清单)

## 来源与界面

从 `61192a3b` 的 `LocalModelsSettings.tsx` 迁入本地模型的列表、地址编辑、确认卡、进度和错误展示。筛选执行环境由新工作台提供。模型清单来自所选 Node。没有提供数据的磁盘空间和运行中模型状态分别保留为未知。

用同一份虚构目录模型打开下载确认卡、展开摘要并勾选使用限制，在两个宽度分别比较迁前和迁后截图。两组确认卡均逐像素一致。确认卡的试验使用可记录用户操作的组件，实际发行入口在本批交付地址配置与只读清单。

| 窗口 | 原工作台                                                         | 迁入后                                                          |
| ---- | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| 桌面 | [原图](skeleton-screens/original-local-model-review-desktop.png) | [现图](skeleton-screens/current-local-model-review-desktop.png) |
| 手机 | [原图](skeleton-screens/original-local-model-review-narrow.png)  | [现图](skeleton-screens/current-local-model-review-narrow.png)  |

## 平台、Node 和 Firefox 联验

- 两个已配对的 Teloa Node 读取不同的合成 Ollama 服务。26 个模型分两页返回，已加载模型报告 8192 个上下文 token。运行时没有提供 `/api/ps` 时，已安装模型仍可查看，加载情况为未知。
- 保存地址只更新指定环境。两个相同的保存请求产生一个新修订。用过期修订改地址返回冲突；正在读取时改址，旧清单也返回冲突。撤销配对后无法读取该环境的保存地址。
- 手机宽度从设置菜单进入，翻页、切换环境、收到旧环境的迟到回包、编辑地址再刷新。断开 Node 后页面收起现场清单，继续显示保存地址。浏览器只与平台同源通信。
- Node 仅向保存的服务发送规定的 GET 请求。合成服务返回重定向，Node 终止读取，目标地址收到零次跟随请求。目录确认的组件测试使用内存回执，平台端接入路由、权重下载和移除需各自的实施及验收。

[配对、改址和浏览器用例](../../../../../tests/community/local-model-inventory.test.mjs) · [原确认卡操作](../../../../../tests/community/local-model-view.test.mjs) · [Ollama 安装清单](https://docs.ollama.com/api/tags) · [Ollama 已加载模型](https://docs.ollama.com/api/ps)
