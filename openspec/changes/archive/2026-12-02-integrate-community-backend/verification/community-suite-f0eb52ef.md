# 社区版候选 f0eb52ef 的双系统回归

2026-11-30，从固定提交 `f0eb52ef` 准备两份独立源码和测试库，按新版工作区包冻结安装。Ubuntu arm64 运行 `node tests/community/run-suite.mjs --serial --shard=1/2`，macOS arm64 运行同一命令的 `--shard=2/2`。发行包和完整源码检出的构建及原生启动另有[安装记录](pre-release-review.md#完整源码检出按新版包安装)。

| 分片       | 运行器报告项数 | 通过 | 失败 | 跳过 | 取消 | 用时        |
| ---------- | -------------: | ---: | ---: | ---: | ---: | ----------- |
| Ubuntu 1/2 |            253 |  252 |    0 |    1 |    0 | 43 分 43 秒 |
| macOS 2/2  |            251 |  249 |    2 |    0 |    0 | 53 分 32 秒 |
| 合计       |            504 |  501 |    2 |    1 |    0 |             |

macOS 的两项失败包含运行器报告的一项文件级失败。表中按原始分片计数，下文单独记录复验结果。

## 设备和本地识别

Ubuntu 分片跳过的项目需要 Android Chrome。在同一提交的 macOS 检出中使用 Android Chrome、Firefox、固定的本地 SenseVoice 模型和合成语音运行两份网页录音测试，5/5 通过，零跳过。[浏览器录音](../../../../../tests/community/web-voice-browser.test.mjs) · [本地识别](../../../../../tests/community/web-voice.test.mjs)

## macOS 原始失败与单独复验

- 员工录入业务记录的浏览器用例在等待授权请求回执时超时。同一提交单独复验通过。后续提交 `db943042` 在浏览器收到写入失败提示后扣住一次刷新读取，在这段时间用真实指针重试，核对两次请求的编号和参数相同、授权只产生一次修订。该场景与授权读取在 macOS、Ubuntu 上分别通过 2/2。最初超时的原因仍未查明。[员工授权回执](employee-record-entry.md#刷新后重试已受理的授权)
- 员工资料与检索登记文件的第一项通过。第二项初始化临时 PostgreSQL 时，macOS 上同一 Docker 映射端口接受了 IPv6 连接，但 PostgreSQL 握手超时；显式通过 IPv4 地址则能执行查询。只终止卡住的该文件测试进程，分片继续运行。在原提交设置 `TESTCONTAINERS_HOST_OVERRIDE=127.0.0.1` 和 `NODE_OPTIONS=--dns-result-order=ipv4first` 后，该文件 2/2 通过。独立 Ubuntu 上按原用例联跑此文件和员工录入文件，3/3 通过。[资料登记测试](../../../../../tests/community/material-search-enrollment.test.mjs)

## 团队插件边界和 Node 引擎切换

macOS 分片用已登录的本人身份逐一请求默认平台上的九个团队 DSH 插件操作，包括查看、上传、授权、选择和使用，每个操作均返回 404。[默认部署测试](../../../../../tests/community/team-extensions.test.mjs)

另在修复浏览器主题后的工作台构建上安装固定版 DSH `0.2.1-rc.2` 和候选版 `0.2.1-rc.3`，用本地合成模型端点联跑引擎对照与私人助手工具测试。三项全部通过，包括候选引擎继续处理固定版留下的失败输入。两版均报告平台 `0.1.0` 和相同的工作台入口摘要 `3bca97d22a93e4e365839c55e5629aab7f05728ce4ad39476aa28992b42b2e39`。[引擎切换](../../../../../tests/community/engine-upgrade/compare.mjs) · [私人助手与无工具侧聊](../../../../../tests/community/personal-environment-tools.test.mjs)
