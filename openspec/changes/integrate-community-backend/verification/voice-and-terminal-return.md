# 手机口述编号和终端侧聊选段

2026-11-24 在固定版 DSH 和本地 SenseVoice 上复核 [R08 的两条入口](../../../../docs/architecture/foundation/a7-refactor-plan/entrypoints.md)。录音与终端内容均为合成样本。

| 操作                                                                                   | 实际结果                                                                                                                                                                |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 在 Firefox 和 Android 15 的 Chrome 打开录音，录入含工单号 742 的短句，同时在输入框打字 | 两端均保留手打的前缀，本地识别结果含 742。此时主聊仍有 0 条消息。改成 743 再发送，两端各自的主聊均只保存改后的正文和 Node 的一条回复。执行文件表有 0 条记录。           |
| 取消录音，或在本地模型尚未就绪时打开语音入口                                           | 原有草稿保留，用户可继续输入。在另一段对话和悬浮助手间切换，转写仍回到发起它的草稿。                                                                                    |
| 同一浏览器打开六个标签页，从手动终端的一行输出发起私人侧聊                             | 六页共用一条工作台事件流。Node 收到一次带所选终端文字的提问。关闭侧聊、重新连接原终端后，从原对话找回完整回答。用户选中回答中的一个词带回主聊，平台只保存所选文字一次。 |
| 用固定版 DSH 跑侧聊，模型主动请求一次工具                                              | 模型实际收到 0 个工具。工作目录中的合成标记没有进入上下文，预期文件没有被创建。                                                                                         |

含编号的合成 WAV 为 16 kHz 单声道。设置 `TELOA_TEST_SPEECH_NUMBER_WAV`、`TELOA_TEST_SPEECH_DIR` 和 `TELOA_TEST_ANDROID_SERIAL`，运行 `node --test tests/community/web-voice-browser.test.mjs`，Firefox 和 Android Chrome 2/2 通过。沿用原季度报告样本，联跑 `web-voice-browser.test.mjs`、`web-voice.test.mjs` 和 `side-question-driver.test.mjs`，6/6 通过，均无跳过。[网页录音用例](../../../../tests/community/web-voice-browser.test.mjs) · [Node 录音处置](../../../../tests/community/web-voice.test.mjs) · [固定 DSH 无工具用例](../../../../tests/community/side-question-driver.test.mjs)

终端用例首次运行在等候终端输出时超时，尚未进入侧聊。相同实现独立复跑完整场景 1/1 通过，应用批准在终端暂停读取时仍可办理。第三方语音服务的选型及接入另行确认。[终端与回传用例](../../../../tests/community/interactive-terminal-browser.test.mjs)
