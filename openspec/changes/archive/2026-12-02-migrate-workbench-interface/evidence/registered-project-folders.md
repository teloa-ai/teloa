# S05 按执行环境收藏项目目录

2026-11-25，从基准 `61192a3b` 迁入执行位置设置中的原目录表单、调整顺序、名称冲突处理及移除确认。Firefox 通过原深链 `#settings?section=teloa-workspaces` 打开正式工作台，平台和两台配对 Node 使用一次性数据。使用者操作见[保存常用的项目目录](../../../../../docs/teams/conversation-environments.md#保存常用的项目目录)。

| 操作                 | 实际结果                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 在电脑和容器间切换   | 两台机器可各自登记叫作 `project` 的目录。切换回原环境，路径输入草稿恢复。文件、相对路径和团队 Node 均不能登记为私人目录。                                                 |
| 改名、排序及核对冲突 | 将第二个目录上移后从平台读回新顺序。在另一客户端改名，原输入保留，复核新名称后才能提交。两个同时发起的改名请求只受理一个。                                                |
| 重复、离线及撤权     | 同号同时提交返回同一回执，改参重放被拒。用符号链接重复登记返回原编号。Node 断开后，仍能读取已登记名称和原回执，新登记须待上线。撤销配对后，原接口和回执均拒绝读取或重放。 |
| 在主聊选用、解除登记 | 从原目录选择器打开登记项并确认，关联数变为 1。窄屏勾选确认后移除登记，原对话仍在同一目录执行，并成功读回已有文件。                                                        |

移除确认的原图来自基准中的 `WorkspaceSettings`，给定与当前工作台相同的项目名称及可用宽度。在正式页面取图时，实际变更由本人随后勾选并提交。桌面的确认区均为 746 × 126，窄屏均为 324 × 154，窄屏两张图的 RGB 像素一致。[原桌面](skeleton-screens/original-folder-removal-desktop.png) · [现桌面](skeleton-screens/current-folder-removal-desktop.png) · [原窄屏](skeleton-screens/original-folder-removal-narrow.png) · [现窄屏](skeleton-screens/current-folder-removal-narrow.png)

执行 `node --test --test-concurrency=1 tests/community/registered-project-folders.test.mjs`，平台与 Firefox 两项通过，耗时 50.5 秒。团队可共享的目录登记仍待决定。[测试入口](../../../../../tests/community/registered-project-folders.test.mjs)

## 团队容器与跨设备选用

2026-11-26，在两个独立登录的 Firefox 会话中，桌面设置页给甲团队的「工作容器」添加收藏，窄屏员工对话从甲的收藏中选用。乙有同名容器，也可独立收藏相同路径。设置页按团队名称区分环境。两个团队使用真实的配对 Node 进程和临时目录，进程在本次测试中以容器环境类型登记。[目录收藏范围](../../../../../docs/architecture/entrypoints/d1-conversation-environment.md#按环境收藏工作目录)

打开收藏预览时，对话仍在原目录。点「使用这个目录」后，桌面端看到关联会话数从零变为一。移除甲的收藏后，甲员工仍在所选目录处理下一条消息，原文件内容可读。乙的收藏仍在。用员工身份读取或修改本人的收藏均返回 403，将甲员工的对话改到乙环境返回 409。

执行 `pnpm build:community-native`、`pnpm --filter @teloa/workbench typecheck` 和 `node --test --test-concurrency=1 tests/community/registered-project-folders.test.mjs tests/community/personal-node-enrollment.test.mjs`。构建与类型检查通过，四项测试全部通过，用时 47.9 秒。[测试入口](../../../../../tests/community/registered-project-folders.test.mjs)

## 两个团队容器里的同名目录

从 `50256ed0` 的发行归档启动本机平台。分别在甲、乙团队容器的独立数据卷里创建 `/work/sample-project`，各写入一份标记不同的 `marker.txt`。本人收藏这两个同名目录后得到两个编号。向乙环境提交甲的编号要求移除，平台返回 404。重启平台和 Node 后，两条收藏都能按原环境和原编号读回。

本人移除甲的收藏后，乙的收藏仍可见。从工作台使用的文件接口分别读取两个环境的 `marker.txt`，各自返回原先写入的标记。执行 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`，本机和 Compose 两项安装验收通过，用时 3 分 49 秒。同名目录及卷内文件的断言位于本机安装用例。[双团队目录测试](../../../../../tests/community/native-installation.test.mjs) · [发行归档与组件组合](../../2026-12-02-integrate-community-backend/verification/community-source-package.md#50256ed0-的本机安装与受管程序)

2026-11-27，在全新的 Compose 部署验证员工从原对话打开终端。甲乙两个团队在各自的卷内收藏 `/work/selected-project`，得到两个编号。此时两段员工对话的工作目录均为 `/work`，关联会话数均为零。本人只在甲的对话里选用收藏，关联数变为一，再移除该收藏。此后新开的甲团队终端仍进入选定目录，能读到甲先前写入的文件。乙和私人助手的终端都进入 `/work`，分别读到各自的文件。乙的收藏仍在，私人助手的收藏为空。三个终端实测 UID 依次为助手 1000、甲 0、乙 0。执行 `pnpm test:team-environments` 通过。[三个容器的终端与目录验收](../../../../../tests/community/team-containers.mjs)

## 切换环境期间收到较早的回执

Firefox 先在电脑上收藏一个目录，平台已受理，回执暂扣。切到容器再切回来，收藏第二个目录。在首次响应仍未返回时重试第二项，再让重试的成功响应丢失。两份较早的回执随后到达。再次切换环境并重试，四次提交只用了两个请求号，第二个目录的三次提交共用原号。平台的收藏修订号为 2。[浏览器和数据库用例](../../../../../tests/community/registered-project-folders.test.mjs)

修正前，仅暂扣第一个目录的回执就能复现第二项重试换号。现在每次发送都标识自己的尝试，较早的响应只能清除它自己留下的重试信息。工作台构建、类型检查通过。与成果发布规则、资料目录、计划交接和群回复草稿串行复验，13/13 通过，用时 4 分 36 秒。[共用的写入逻辑](../../../../../packages/teloa/workbench/src/client/use-workbench-write.ts)

## 目录仍在读取时保留改名草稿

2026-11-28，Firefox 在个人环境编辑收藏名称，切到容器再切回个人环境，同时暂扣个人环境的目录读取回执。修复前，页面同时报告正在同步和「正在编辑的工作区已被移除」。现在只在目录清单返回且其中确实没有原收藏时提示移除。回执中仍有原收藏时，编辑框保留未保存的名称。实际从另一入口移除收藏时，本人仍可复制只读草稿。收起草稿或确认移除后，键盘焦点回到「项目工作区」标题。

旧 macOS 全量候选 `7d92e664` 的两项目录浏览器用例在首次打开本机设置页时超时。专项改用 Firefox 直连回环服务，保留原超时和两套登录。运行 `node --test tests/community/registered-project-folders.test.mjs`，macOS 3/3 通过（89 秒），独立 Ubuntu 3/3 通过（67 秒）。两边均覆盖目录清单暂扣、真正移除与同名团队目录分别选用。工作台构建和类型检查通过。[浏览器和数据库用例](../../../../../tests/community/registered-project-folders.test.mjs)
