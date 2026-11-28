# 发行候选的工作台回归

## 冻结提交 `1d8210b9`

2026-11-28，从独立检出运行 `node tests/community/run-suite.mjs --serial`。TAP 统计 485 项，462 项通过、21 项失败、2 项按条件跳过，零取消，总用时 2 小时 6 分 14 秒。失败均发生在浏览器测试，前 16 项在导航、控件或响应处超时；末段涉及 Office、PDF、源文件、电子表格和搜索深链。以整轮的实际失败数保留此结果。[运行入口](../../../../tests/community/run-suite.mjs)

## 候选 `9936b342` 的移动录音与本地识别

常规回归中的 Android 录音用例需要专用设备，本地识别用例需要已准备的固定模型和合成 WAV。使用 Android 15 验收模拟器、从发行安装准备的模型及合成录音，在该提交的干净检出中按名称单跑这两项。Android Chrome 在发起时的草稿中接收录音转写、保留编辑并清除已取消的录音；本地 SenseVoice 的识别文字中同时出现预期的两个词。2/2 通过，零跳过、零取消，用时 64.8 秒。[手机浏览器操作](../../../../tests/community/web-voice-browser.test.mjs) · [固定模型断言](../../../../tests/community/web-voice.test.mjs)

## macOS 上的 `9936b342` 整轮

从该提交的独立检出、冻结依赖和对应发行镜像执行同一串行命令。488 项中 296 项通过、190 项失败、2 项按条件跳过，零取消，总用时 1 小时 14 分 20 秒。189 项在 Firefox 首次导航时报告 `NS_ERROR_NET_RESET`。另一项在浏览器导航失败后等待模拟工具调用退出，单独终止该测试进程后整轮跑完。[挂起原因及故障注入复验](../../migrate-workbench-interface/evidence/tool-process-outcomes.md#首次导航失败时结束模拟执行)

同机另启 Firefox，对最小 HTTP 页面和仍在监听的原测试平台分别读取首页，两者均返回 200。选取本轮失败的应用依赖锁用例，在原检出启动另一测试进程，两个断言场景均通过。相同的整轮失败未能在这些单独运行中重现，连接重置的起因尚未确定。[应用依赖锁用例](../../../../tests/community/application-dependency-lock.test.mjs)

在独立的 Ubuntu 26.04.1 arm64 上检出签署提交 `0c1e70a6` 的九个新包，用 Node.js 24.22.3 和 pnpm 11.7.0 冻结安装并构建。运行应用依赖锁和工具过程组浏览器用例，3/3 通过，零跳过，用时 36.0 秒。该提交包括上述测试清理修正。[工具过程组用例](../../../../tests/community/tool-activity-browser.test.mjs)
