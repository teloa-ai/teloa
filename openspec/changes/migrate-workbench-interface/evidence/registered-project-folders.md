# S05 私人环境的项目目录

2026-11-25，从基准 `61192a3b` 迁入执行位置设置中的原目录表单、调整顺序、名称冲突处理及移除确认。Firefox 通过原深链 `#settings?section=teloa-workspaces` 打开正式工作台，平台和两台配对 Node 使用一次性数据。使用者操作见[保存常用的项目目录](../../../../docs/teams/conversation-environments.md#保存常用的项目目录)。

| 操作                 | 实际结果                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 在电脑和容器间切换   | 两台机器可各自登记叫作 `project` 的目录。切换回原环境，路径输入草稿恢复。文件、相对路径和团队 Node 均不能登记为私人目录。                                                 |
| 改名、排序及核对冲突 | 将第二个目录上移后从平台读回新顺序。在另一客户端改名，原输入保留，复核新名称后才能提交。两个同时发起的改名请求只受理一个。                                                |
| 重复、离线及撤权     | 同号同时提交返回同一回执，改参重放被拒。用符号链接重复登记返回原编号。Node 断开后，仍能读取已登记名称和原回执，新登记须待上线。撤销配对后，原接口和回执均拒绝读取或重放。 |
| 在主聊选用、解除登记 | 从原目录选择器打开登记项并确认，关联数变为 1。窄屏勾选确认后移除登记，原对话仍在同一目录执行，并成功读回已有文件。                                                        |

移除确认的原图来自基准中的 `WorkspaceSettings`，给定与当前工作台相同的项目名称及可用宽度。在正式页面取图时，实际变更由本人随后勾选并提交。桌面的确认区均为 746 × 126，窄屏均为 324 × 154，窄屏两张图的 RGB 像素一致。[原桌面](skeleton-screens/original-folder-removal-desktop.png) · [现桌面](skeleton-screens/current-folder-removal-desktop.png) · [原窄屏](skeleton-screens/original-folder-removal-narrow.png) · [现窄屏](skeleton-screens/current-folder-removal-narrow.png)

执行 `node --test --test-concurrency=1 tests/community/registered-project-folders.test.mjs`，平台与 Firefox 两项通过，耗时 50.5 秒。团队可共享的目录登记仍待决定。[测试入口](../../../../tests/community/registered-project-folders.test.mjs)

2026-11-26，本人确认收藏按执行环境归本人所有。上表验证的是私人环境，团队容器另需联验。[目录收藏范围](../../../../docs/architecture/entrypoints/d1-conversation-environment.md#按环境收藏工作目录)
