# 手机口述编号和终端侧聊选段

2026-11-24 在固定版 DSH 和本地 SenseVoice 上复核 [R08 的两条入口](../../../../../docs/architecture/foundation/a7-refactor-plan/entrypoints.md)。录音与终端内容均为合成样本。

| 操作                                                                                   | 实际结果                                                                                                                                                                |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 在 Firefox 和 Android 15 的 Chrome 打开录音，录入含工单号 742 的短句，同时在输入框打字 | 两端均保留手打的前缀，本地识别结果含 742。此时主聊仍有 0 条消息。改成 743 再发送，两端各自的主聊均只保存改后的正文和 Node 的一条回复。执行文件表有 0 条记录。           |
| 取消录音，或在本地模型尚未就绪时打开语音入口                                           | 原有草稿保留，用户可继续输入。在另一段对话和悬浮助手间切换，转写仍回到发起它的草稿。                                                                                    |
| 同一浏览器打开六个标签页，从手动终端的一行输出发起私人侧聊                             | 六页共用一条工作台事件流。Node 收到一次带所选终端文字的提问。关闭侧聊、重新连接原终端后，从原对话找回完整回答。用户选中回答中的一个词带回主聊，平台只保存所选文字一次。 |
| 用固定版 DSH 跑侧聊，模型主动请求一次工具                                              | 模型实际收到 0 个工具。工作目录中的合成标记没有进入上下文，预期文件没有被创建。                                                                                         |

含编号的合成 WAV 为 16 kHz 单声道。设置 `TELOA_TEST_SPEECH_NUMBER_WAV`、`TELOA_TEST_SPEECH_DIR` 和 `TELOA_TEST_ANDROID_SERIAL`，运行 `node --test tests/community/web-voice-browser.test.mjs`，Firefox 和 Android Chrome 2/2 通过。沿用原季度报告样本，联跑 `web-voice-browser.test.mjs`、`web-voice.test.mjs` 和 `side-question-driver.test.mjs`，6/6 通过，均无跳过。[网页录音用例](../../../../../tests/community/web-voice-browser.test.mjs) · [Node 录音处置](../../../../../tests/community/web-voice.test.mjs) · [固定 DSH 无工具用例](../../../../../tests/community/side-question-driver.test.mjs)

终端用例首次运行在等候终端输出时超时，尚未进入侧聊。相同实现独立复跑完整场景 1/1 通过，应用批准在终端暂停读取时仍可办理。第三方语音服务的选型及接入另行确认。[终端与回传用例](../../../../../tests/community/interactive-terminal-browser.test.mjs)

## R08.2 整体验收

2026-11-24，在 `bd2d60c3` 的同一套运行产物上，串起网页录音、两种 Node 连接方向、终端选段、群聊与员工侧聊，以及固定版 DSH 的空工具问答，七个测试文件共 10/10 通过，跳过 0。Firefox 和 Android Chrome 都实际录入、改写并取消。识别完成和用户取消后，Node 的录音缓冲区均已清空。六个标签页共享对话流，慢终端期间仍能办理批准。群消息的选段只送到本人的私人助手，员工一对一的选段回原团队环境。另跑助手小窗与群讨论的五项浏览器用例，5/5 通过，其中小窗在十种工作台语言下均可打开。[小窗实测](../../2026-12-02-migrate-workbench-interface/evidence/workbench-interrupted-actions.md#助手小窗与群附件的鼠标按下位置) · [群侧聊](../../../../../tests/community/group-side-chat.test.mjs) · [员工侧聊](../../../../../tests/community/employee-side-chat.test.mjs)

以上覆盖本批默认的本地语音入口。外部识别供应商仍待选择。

2026-11-25，项目负责人选定 MiniMax 后，已复验从设置选用到原对话草稿的交付路径。[可选 MiniMax 识别](../../2026-12-02-migrate-workbench-interface/evidence/minimax-recognition.md)

## 录音草稿中的编号

2026-11-25，固定版回归中本地模型曾将合成编号 `742` 写作 `7,42`。浏览器用例逐字核对 Node 实际返回的转写和原输入框新增的文字，再将编号人工改为 `743` 并发送。平台历史只出现改正后的消息及对应回复，原始录音没有成为附件。真实本地模型和带有编号错误的合成回执分别覆盖 Firefox 与 Android Chrome。[D3 语音范围](../../../../../docs/architecture/entrypoints/d3-voice-and-devices.md#转写和发送d3-d02) · [可复跑用例](../../../../../tests/community/web-voice-browser.test.mjs)

## 已取得麦克风但音频时钟没有启动

2026-11-26，独立检出 `90b78d59` 的两条 Firefox 录音回归停在开始录音。本机 Firefox 155 在独立的可见测试页面里也出现音频时钟持续为零。原测试用的合成声源等待自身时钟启动，浏览器还没把已生成的输入轨交给工作台。在已取得输入轨的另一项对照中，工作台等待音频处理器或时钟启动时也会一直占用麦克风。

现在合成声源先交付已取得的轨道，播放时才等扬声器。工作台在浏览器授予麦克风后开始计时。处理器加载、音频时钟启动及首块采样共用原有的 8 秒时限，超时释放输入轨。系统授权框可以继续等待，也可以由用户取消。Firefox 故意暂停录音时钟后，页面提示保留草稿、能再点「开始录音」，第三方请求为零。[采集和释放](../../../../../packages/teloa/workbench/src/client/voice/microphone.ts) · [15 项媒体回归](../../../../../tests/community/optional-settings/voice-media-cases.ts)

本轮成功录音使用同机 Linux 容器中的 Firefox 155、PulseAudio 虚拟输出和 Android Chrome。在测试环境将 `TELOA_TEST_VOICE_FIREFOX_WS` 指向同版本的 Playwright `run-server` 即可让两项 Firefox 语音测试使用该设备。浏览器只为当前用例转发其本地平台端口。正常本机运行可直接启动 Firefox。[测试浏览器入口](../../../../../tests/community/voice/firefox.mjs)

`node --test --test-concurrency=1 tests/community/minimax-recognition.test.mjs tests/community/web-voice-browser.test.mjs` 共 4/4 通过，零跳过，耗时 74 秒。一次本地 SenseVoice 回文把编号分成 `7,4,2`，用例保留这段原文并验证手动改成 `743` 后的消息。MiniMax 使用本地模拟服务，核对了显式选用、录音中更换配置、取消及回到原草稿。本机 macOS Firefox 当轮的正常录音仍未通过。[MiniMax 浏览器用例](../../../../../tests/community/minimax-recognition.test.mjs) · [本地识别用例](../../../../../tests/community/web-voice-browser.test.mjs)

## 补验发布构建的 Android 录音与本地识别

2026-11-29，`7ed997d6` 的发行构建在 Firefox 和 Android Chrome 模拟器上用真实 SenseVoice 识别了同一段合成录音。首轮 4/5 通过，直接调用 Node 的一项拒绝了 macOS 音频工具额外写入的 `FLLR` 块。保留全部采样并按网页录音格式重新封装后，两个文件联跑 5/5 通过，零跳过，耗时 116 秒。直接调用的用例现在先核对输入文件，格式不符时提示所需参数。[浏览器回归](../../../../../tests/community/web-voice-browser.test.mjs) · [直接识别回归](../../../../../tests/community/web-voice.test.mjs)

对已是 16 kHz、单声道、16 位 PCM 且不超过 15 秒的合成 WAV，可使用下列命令生成直接识别用的测试文件。将 `TELOA_TEST_SPEECH_WAV` 指向新文件。

```sh
python3 - input.wav browser-pcm.wav <<'PY'
import sys, wave
with wave.open(sys.argv[1], 'rb') as source:
    assert (source.getframerate(), source.getnchannels(), source.getsampwidth()) == (16000, 1, 2)
    assert source.getcomptype() == 'NONE' and 0 < source.getnframes() <= 15 * 16000
    params = source.getparams()
    samples = source.readframes(source.getnframes())
with open(sys.argv[2], 'xb') as output, wave.open(output, 'wb') as target:
    target.setparams(params)
    target.writeframes(samples)
PY
```

2026-11-28，用 `ebe37b17` 的构建、专用 Android 模拟器和已准备的本地 SenseVoice，联跑 `web-voice-browser.test.mjs` 与 `web-voice.test.mjs`。两端浏览器都能把合成录音的转写送回原草稿，保留正在键入的文字，并在取消时清理录音。首轮 4/5 通过。直接交付给 Node 的测试 WAV 在音频数据前含额外的 RIFF 填充块，未满足内部录音格式。将同一段 16 kHz 单声道 PCM 按该格式重新封装后，5/5 通过，零跳过，耗时 71 秒。测试结束后模拟器没有遗留反向端口映射。这次单独补验保留了先前 Ubuntu 全套运行中两项条件跳过的原始记录。

## 候选 251027b5 的跨设备本地转写

2026-11-29，从签署提交 `251027b5` 单独提取新包和测试，以冻结依赖离线安装并运行默认构建。Firefox 与专用 Android Chrome 模拟器使用同一段合成的季度报告录音，由预先准备的本地 SenseVoice 识别。两端均核对了草稿原文、录音期间的编辑和取消。另从平台主动连接及 Node 主动连接两个方向核对录音归属，直接向已准备的识别器提交原录音也能读回报告和日期。两个测试文件串行运行，5/5 通过，零跳过，耗时 126 秒。运行结束后模拟器的反向端口映射为空。[浏览器用例](../../../../../tests/community/web-voice-browser.test.mjs) · [Node 用例](../../../../../tests/community/web-voice.test.mjs)

## 2062c129 的发行包录音补验

2026-12-01，使用 `2062c129` 的测试源码和 `cf92ae44` 离线发行包构建，在专用只读 Android 15 模拟器运行 Chrome 124.0.6367.219。浏览器的合成音源经配对 Node 的实际 SenseVoice 识别。切换对话时停止录音，真实转写只进入发起处并保留录音期间键入的内容。取消直接结束录音，转写完成时历史仍为空。编辑后主动发送才产生消息，执行文件表记录数为零。手机用例 1/1 通过，零失败、跳过或取消，用时 74.9 秒。清理端口转发并停止实例后，设备和转发列表均为空。[用例](../../../../../tests/community/web-voice-browser.test.mjs) · [构建与测试源码](community-suite-release-candidates.md#2062c129-的整轮测试源码)

同一发行包在 macOS Firefox 使用相同合成录音及本地 SenseVoice，桌面用例 1/1 通过，用时 36.0 秒，零失败、跳过或取消。还从设置中的助手小窗录音，核对转写回到私人助手主聊，另一段对话保留自己的草稿。连同[本地识别与录音投递的三项测试](community-suite-release-candidates.md#2062c129-的整轮测试源码)，这批语音验收共 5/5 通过。

## ea2c21a3 的正式包网页语音

在本候选的冻结源码构建上，用同一段合成录音和已准备的本地 SenseVoice 复验。Node 的直接识别、无模型时的只读检查和两种连接方向的音频交付 3/3 通过。macOS Firefox 和专用只读 Android 15 模拟器中的 Chrome 各通过 1 项。两端均核对实际转写进入原草稿、保留录音期间的手动输入及取消后不提交录音。

三个测试进程合计 5/5 通过，零失败、取消或跳过，相应用时 21.6、63.2 和 114.6 秒，退出码均为 0。结束后确认该模拟器已停止。[浏览器用例](../../../../../tests/community/web-voice-browser.test.mjs) · [Node 用例](../../../../../tests/community/web-voice.test.mjs) · [同版本发行核验](release-ea2c21a3.md)

## 4905d9f5 的手机网页录音

2026-12-01，从 `4905d9f5` 正式源码包离线构建工作台，用同一 Git 归档构建测试所需平台和 Node。专用只读 Android 15 模拟器的 Chrome 使用合成录音和已准备的本地 SenseVoice。打开手机网页录音，核对取消后无转写、录音期间键入内容保留、转写回到发起录音的草稿，以及编辑后发送才写入原对话。平台执行附件表无录音记录。

使用 `node --test --test-concurrency=1 --test-reporter=tap --test-name-pattern='^Android Chrome records' tests/community/web-voice-browser.test.mjs` 执行该手机用例。1/1 通过，零失败、取消或跳过，用例用时 68.1 秒，启动和测试脚本均退出 0。测试完成后确认专用模拟器停止。[录音及平台回执断言](../../../../../tests/community/web-voice-browser.test.mjs) · [同版发行源码包](release-4905d9f5.md)
