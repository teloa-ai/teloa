# 发行候选的工作台回归

## 冻结提交 `1d8210b9`

2026-11-28，从独立检出运行 `node tests/community/run-suite.mjs --serial`。TAP 统计 485 项，462 项通过、21 项失败、2 项按条件跳过，零取消，总用时 2 小时 6 分 14 秒。失败均发生在浏览器测试，前 16 项在导航、控件或响应处超时；末段涉及 Office、PDF、源文件、电子表格和搜索深链。以整轮的实际失败数保留此结果。[运行入口](../../../../tests/community/run-suite.mjs)

## 候选 `9936b342` 的移动录音与本地识别

常规回归中的 Android 录音用例需要专用设备，本地识别用例需要已准备的固定模型和合成 WAV。使用 Android 15 验收模拟器、从发行安装准备的模型及合成录音，在该提交的干净检出中按名称单跑这两项。Android Chrome 在发起时的草稿中接收录音转写、保留编辑并清除已取消的录音；本地 SenseVoice 的识别文字中同时出现预期的两个词。2/2 通过，零跳过、零取消，用时 64.8 秒。[手机浏览器操作](../../../../tests/community/web-voice-browser.test.mjs) · [固定模型断言](../../../../tests/community/web-voice.test.mjs)

## macOS 上的 `9936b342` 整轮

从该提交的独立检出、冻结依赖和对应发行镜像执行同一串行命令。488 项中 296 项通过、190 项失败、2 项按条件跳过，零取消，总用时 1 小时 14 分 20 秒。189 项在 Firefox 首次导航时报告 `NS_ERROR_NET_RESET`。另一项在浏览器导航失败后等待模拟工具调用退出，单独终止该测试进程后整轮跑完。[挂起原因及故障注入复验](../../migrate-workbench-interface/evidence/tool-process-outcomes.md#首次导航失败时结束模拟执行)

同机另启 Firefox，对最小 HTTP 页面和仍在监听的原测试平台分别读取首页，两者均返回 200。选取本轮失败的应用依赖锁用例，在原检出启动另一测试进程，两个断言场景均通过。相同的整轮失败未能在这些单独运行中重现，连接重置的起因尚未确定。[应用依赖锁用例](../../../../tests/community/application-dependency-lock.test.mjs)

在独立的 Ubuntu 26.04.1 arm64 上检出签署提交 `0c1e70a6` 的九个新包，用 Node.js 24.22.3 和 pnpm 11.7.0 冻结安装并构建。运行应用依赖锁和工具过程组浏览器用例，3/3 通过，零跳过，用时 36.0 秒。该提交包括上述测试清理修正。[工具过程组用例](../../../../tests/community/tool-activity-browser.test.mjs)

## Ubuntu 整轮发现的问题及定向复验

从 `8fc48512` 的新职责包另建干净目录，离线冻结安装并构建。把发行包构建的四个镜像载入虚拟机，逐个核对载入前后的镜像标识，四个均一致。在 Ubuntu 运行四份 OAuth 测试，8/8 通过。另跑文件发布的接口与浏览器两份测试，3/3 通过。前者修正了平台交付过期令牌的问题，后者修正了刷新页面时的失败注入。[续期与凭据](application-oauth.md) · [原消息的文件](../../migrate-workbench-interface/evidence/reply-files.md)

同一轮还复现了创建测试资料触发刷新时菜单暂时隐藏，以及无音频输出服务时 Firefox 录音时钟停止。各自的成因、操作和复验结果见[资料索引](../../migrate-workbench-interface/evidence/keyword-index.md#点重建时清单发生变化)和[网页录音](../../migrate-workbench-interface/evidence/minimax-recognition.md)。整轮结果以对应冻结提交的完整 TAP 为准。

## 冻结提交 `0c1e70a6` 的 Ubuntu 串行结果

2026-11-28，在独立 Ubuntu 26.04.1 arm64 虚拟机中，用上述冻结构建执行 `node tests/community/run-suite.mjs --serial`。488 项中 481 项通过，5 项失败，2 项按条件跳过，零取消，用时 2 小时 5 分 4 秒。跳过项是 Android Chrome 录音和预备模型的本地 SenseVoice 识别。两项在 macOS 配合验收模拟器及固定模型的独立实测见本页上方。

前四个失败分别为续期令牌、回到原消息读取文件、重建资料索引和 Firefox 录音，专项回执见上一节。第五个失败是任务虽已暂停，浏览器未完成原回执核对。用鼠标按住按钮并改变布局，独立复现了同一表现。修正后的任务目录用例在 Ubuntu 和 macOS 都核对到原请求的 200 响应，写入次数保持为一。[丢失暂停回执的复验](../../migrate-workbench-interface/evidence/work-directory-navigation.md#从任务详情核对丢失的暂停回执)

## 从发行包重建候选 `b689cb95`

2026-11-28，用 `pnpm community:pack` 生成源码包，SHA-256 为 `2aa1a6c748e1d9682ecf0668bb8e1ecc749ae74c943b79ac3816ca8a42744af0`。独立 Ubuntu 主机解包后核对清单的完整 Git 提交号，在包内离线冻结安装并构建九个职责包。随后从该目录用 Compose 构建平台、Node 和 Temporal Worker，用发行 Dockerfile 构建工具执行器。串行回归从同一提交的检出启动，显式选择下表中的四个本地镜像。[源码包生成与核对](community-source-package.md) · [回归入口](../../../../tests/community/run-suite.mjs)

| 组件            | Ubuntu arm64 本地镜像 ID（SHA-256）                                |
| --------------- | ------------------------------------------------------------------ |
| 平台            | `3f37a0fbc11bdc08473ebb25e021906bdc2bc41b7953179d88197410fd8ebaa8` |
| Node            | `b3c616e37934ab61954f318b5831ebff7557a945e2b4a04f9112d4a9de8bfeb8` |
| Temporal Worker | `7b11d0ccab2c1faade508546b4839b8fbbbc74490bd8dc89bb6482446219ab23` |
| 工具执行器      | `d8f763db5b6ebcd91812d7ec337793f02429e574e2de5eae310466b0d4fb25df` |

## 在候选 `2dd82e75` 复验三处工作台修复

Ubuntu 从新归档离线冻结安装并构建了发行目录及同一提交的九个职责包，随后从发行目录重建四个镜像。归档 SHA-256 为 `08bce94b7f757a0692b78eb523e8d40b8ab33113562a5ab5dbc7cbae2477e6f6`。与 `b689cb95` 逐件对比，1,823 个文件的路径和模式相同，内容变化仅在发行清单及工作台的副本回执、员工脚本许可、市场来源详情三个组件。[副本回执](../../migrate-workbench-interface/evidence/publication-recovery.md#副本正文重新出现时核对撤回) · [员工许可](../../migrate-workbench-interface/evidence/skill-program-permissions.md#清单加载期间核对员工已有许可) · [市场详情](../../migrate-workbench-interface/evidence/market-directory-navigation.md#官方条目的资源清单在展开来源详情时到达)

在该提交的独立检出串行运行副本发布、员工脚本许可、市场兼容、目录往返和扩展运行状态五份测试，9/9 通过，用时 187.7 秒。覆盖停用后旧地址拒绝新调用、清单加载期间核对已授权的脚本，以及副本恢复阅读时读取原撤回回执。另以分支共同祖先 `0a13f393` 为比较基线执行 `pnpm check:quality`，检查 3,147 个变更文件，通过。七份构建、发行包、来源和文档路径检查共 10/10 通过。前端清册读取了 53 行的原版和新版双视口图片，并核对 74 个固定版上游包。各项交互的实施进度仍按[原工作台注册清册](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)记录。
