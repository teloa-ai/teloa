# T02 分享一版项目记忆

在来源项目点「项目上下文」，从一条记忆或其历史版本进入分享表单。接收项目显示固定版本，来源更新后由本人核对差异并采用。原组件取自 `61192a3b` 的 `ProjectContextPanel.tsx`，两端的图都使用同一组虚构的交付日期。[正式规则](../../../../docs/architecture/core/b4-context/memory-sources.md#跨项目分享一版记忆) · [操作说明](../../../../docs/teams/scoped-memory.md#分享一版项目记忆)

| 视口            | 原工作台                                                                      | 独立工作台                                                                    |
| --------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 桌面 1366 × 860 | [两个版本并排](skeleton-screens/original-project-memory-share-desktop.png)    | [接收项目核对两版](skeleton-screens/current-project-memory-share-desktop.png) |
| 窄屏 390 × 844  | [两个版本上下排列](skeleton-screens/original-project-memory-share-narrow.png) | [核对后采用](skeleton-screens/current-project-memory-share-narrow.png)        |

2026-11-26 在 PostgreSQL、实际工作台和成对连接的 Teloa Node 上验证，Node 使用合成模型回合。

- 原项目有两版时，本人在 Firefox 选择第 1 版。平台已保存后中断响应，再按一次原按钮，接收项目仍只有一个分享。查看第 1、2 版差异时，另一窗口把来源改到第 3 版，原比较停止接受确认。本人返回后焦点落回原按钮，重新比较后才采用第 3 版。撤销分享后两端不再提供正文。[浏览器验收](../../../../tests/community/project-memory-sharing-browser.test.mjs)
- 两个团队各有一名员工参加接收项目。两人均可读第一份依据，只有一人获准读第二份。只有该人能在列表和发往 Node 的下一轮输入中读到结论。撤权后，结论和沿旧权限取得的上一轮消息均从新输入移除。单独授予另一组完整依据后可再次读取，来源项目撤下该依据后再次收起。本人独立提供的说明一直可读。[权限和平台回执](../../../../tests/community/project-memory-shares.test.mjs)
- 并发分享同一版只建立一个有效关系。原请求在撤销后重试返回原回执。本人重新分享会得到新的分享编号。撤回来源正文后保留分享状态供本人核对。

运行 `node --test --test-concurrency=1 tests/community/project-memory-sharing-browser.test.mjs tests/community/project-context-memory.test.mjs tests/community/project-memory-shares.test.mjs tests/community/memory-boundaries.test.mjs`，9 项通过，零跳过、零取消，耗时 47.3 秒。工作台类型检查、生产构建及原生组件构建通过。

## 分享表单刷新时保留所选版本和项目

2026-11-26，独立检出 `7e1af449` 在分享成功但网页丢失回执后，再点击分享时表单没有关闭。同一提交的原用例单跑通过。随后在 Firefox 按住分享按钮，让另一个客户端在同一项目保存一条记忆，等平台重新核对版本、表单按钮禁用后再松手，重现了超时。

修正后，第一次用键盘分享，实际请求成功但响应中断。重试期间刷新清单，两次提交的请求号、接收项目和版本完全相同。接收项目只出现一份第 1 版记忆。若在按下与松手之间改选接收项目，此次操作的请求数为零。接收员工的依据权限继续在读取与派发时核对。[固定目标的浏览器用例](../../../../tests/community/project-memory-sharing-browser.test.mjs) · [依据授权测试](../../../../tests/community/project-memory-shares.test.mjs)

工作台完成生产构建及类型检查，上述四个测试文件 9/9 通过，耗时 82.1 秒。

## 在分享和采用前核对所选正文

2026-11-27 在 Firefox 打开来源项目的第 1 版记忆，再让分享表单收到另一个项目真实保存的第 1 版。修正前，表单接受了这份响应。现在，依据抽屉、分享表单和接收方的版本比较都核对归属、记忆编号及版本。详情读取错误时，本人可在原位置重试。

测试选定接收项目后送入错误的第 1 版，原表单没有显示另一项目的标题，分享按钮不可用，接收项目的分享数为零。在接收方比较第 2 版时，分别换入另一项目的第 2 版和原记忆的第 1 版。两次都没有展示错误正文或提供采用按钮。恢复正确响应后，原项目和所选版本均可继续核对。[浏览器用例](../../../../tests/community/project-memory-sharing-browser.test.mjs)

社区版九包构建和工作台类型检查通过。按顺序运行项目记忆分享界面、跨项目员工读权、项目上下文、归属与依据、员工记忆浏览器五份测试，10/10 通过，耗时 71.6 秒，零跳过、零取消。

## 在权限刷新期间撤销原分享

2026-11-28，Ubuntu 冻结版本在点「撤销分享」后等不到已撤销状态。为单独核对鼠标操作，Firefox 在接收项目按住第 3 版的撤销按钮，触发清单重读并暂扣响应。原构建在松手后没有取得撤销回执。修复后，重读期间收起正文，同时保留本次按下的操作。拖出按钮再松手时请求数为零；在原位置松手后只发一次撤销，平台核对原分享编号和预期版本。重新读取接收项目时，原分享为已撤销，正文为空。

macOS 和 Ubuntu 分别串行运行项目记忆分享的浏览器与接口用例，各 3/3 通过。还验证了旧请求无法重建已撤销的分享，以及两名员工在页面和实际 Node 输入中各自的依据权限。[鼠标操作及平台回执](../../../../tests/community/project-memory-sharing-browser.test.mjs) · [依据权限和固定版本](../../../../tests/community/project-memory-shares.test.mjs)
