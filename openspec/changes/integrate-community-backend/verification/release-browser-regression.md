# 发行候选的工作台回归

## 冻结提交 `1d8210b9`

2026-11-28，从独立检出运行 `node tests/community/run-suite.mjs --serial`。TAP 统计 485 项，462 项通过、21 项失败、2 项按条件跳过，零取消，总用时 2 小时 6 分 14 秒。失败均发生在浏览器测试，前 16 项在导航、控件或响应处超时；末段涉及 Office、PDF、源文件、电子表格和搜索深链。以整轮的实际失败数保留此结果。[运行入口](../../../../tests/community/run-suite.mjs)

## 候选 `9936b342` 的移动录音与本地识别

常规回归中的 Android 录音用例需要专用设备，本地识别用例需要已准备的固定模型和合成 WAV。使用 Android 15 验收模拟器、从发行安装准备的模型及合成录音，在该提交的干净检出中按名称单跑这两项。Android Chrome 在发起时的草稿中接收录音转写、保留编辑并清除已取消的录音；本地 SenseVoice 的识别文字中同时出现预期的两个词。2/2 通过，零跳过、零取消，用时 64.8 秒。[手机浏览器操作](../../../../tests/community/web-voice-browser.test.mjs) · [固定模型断言](../../../../tests/community/web-voice.test.mjs)
